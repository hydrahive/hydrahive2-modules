// Kanalzug einer Spur, einer Gruppe oder der Summe: Eingang → Effekte → Seitenkette → Lautstärke → Panorama → Stumm/Solo → Messpunkt → Ziel.
// Nach Stumm/Solo zweigen die Anteile für Hall und Echo ab.
// Nutzt nur BaseAudioContext, läuft also live und offline gleich.

import { SENDS, type Effects, type SendName } from "../edit/effectModel"
import { EffectChain } from "./effectChain"
import { dbToGain, FADED_MS, ramp } from "./gain"

export { dbToGain }
const METER_SIZE = 2048

export interface StripSettings {
  gainDb: number
  pan: number
  audible: boolean
  effects?: Effects
}

interface Switches {
  id: string
  mute: boolean
  solo: boolean
}

/**
 * Spuren, die klingen. Der Schalter einer Gruppe gilt für alle ihre Spuren, zusätzlich zu deren eigenen. Stumm gewinnt
 * immer. Ist irgendwo Solo an, klingen nur die Solo-Spuren.
 */
export function audibleIds(tracks: readonly (Switches & { group?: string })[], groups: readonly Switches[] | undefined): Set<string> {
  const byId = new Map(groups?.map((g) => [g.id, g]))
  const all = tracks.map((t) => {
    const group = t.group === undefined ? undefined : byId.get(t.group)
    return { id: t.id, mute: t.mute || (group?.mute ?? false), solo: t.solo || (group?.solo ?? false) }
  })
  const anySolo = all.some((t) => t.solo)
  return new Set(all.filter((t) => !t.mute && (!anySolo || t.solo)).map((t) => t.id))
}

export class Strip {
  readonly input: AudioNode
  /** Klang nach den Effekten, vor Seitenkette, Fader und Stumm. Daraus lösen Audiospuren andere Seitenketten aus. */
  readonly tap: GainNode
  private readonly ducker: GainNode
  private readonly chain: EffectChain
  private readonly level: GainNode
  private readonly sends = new Map<SendName, GainNode>()
  private readonly ctx: BaseAudioContext
  private readonly pan: StereoPannerNode
  private readonly gate: GainNode
  /** Verbindung zum Ziel. Beim Umhängen blendet eine neue ein, während die alte ausblendet. */
  private link: { node: GainNode; target: AudioNode }
  private readonly fading = new Map<GainNode, ReturnType<typeof setTimeout>>()
  private readonly split: ChannelSplitterNode
  private readonly meters: AnalyserNode[]
  private readonly buffer = new Float32Array(METER_SIZE)

  constructor(ctx: BaseAudioContext, output: AudioNode, s: StripSettings) {
    this.ctx = ctx
    this.level = new GainNode(ctx, { gain: dbToGain(s.gainDb) })
    this.tap = new GainNode(ctx)
    this.ducker = new GainNode(ctx)
    this.tap.connect(this.ducker).connect(this.level)
    this.chain = new EffectChain(ctx, this.tap, s.effects)
    this.input = this.chain.input
    this.pan = new StereoPannerNode(ctx, { pan: s.pan })
    this.gate = new GainNode(ctx, { gain: s.audible ? 1 : 0 })
    this.link = { node: new GainNode(ctx), target: output }
    this.level.connect(this.pan).connect(this.gate).connect(this.link.node).connect(output)
    // Links und rechts getrennt messen: Ein einzelner Analyser mittelt beide Seiten und zeigt harte Links/Rechts-
    // Signale 6 dB zu leise.
    this.split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
    this.gate.connect(this.split)
    this.meters = [0, 1].map((side) => {
      const meter = new AnalyserNode(ctx, { fftSize: METER_SIZE })
      this.split.connect(meter, side)
      return meter
    })
  }

  /** Absenkung durch die Seitenkette, 1 ohne */
  get duck(): AudioParam {
    return this.ducker.gain
  }

  set(s: StripSettings): void {
    this.chain.set(s.effects)
    this.ramp(this.level.gain, dbToGain(s.gainDb))
    this.ramp(this.pan.pan, s.pan)
    this.ramp(this.gate.gain, s.audible ? 1 : 0)
  }

  /** Anteile für Hall und Echo. `input` liefert deren Eingang und wird nur gefragt, wenn einer gebraucht wird. `now`: ohne Rampe, für neue Züge. `factor`: Lautstärke der Gruppe, denn die Anteile gehen an ihr vorbei */
  send(shares: Record<string, number> | undefined, input: (name: SendName) => AudioNode, now = false, factor = 1): void {
    for (const name of SENDS) {
      const share = (shares?.[name] ?? 0) * factor
      const node = this.sends.get(name)
      if (node) this.ramp(node.gain, share)
      else if ((shares?.[name] ?? 0) > 0) {
        const fresh = new GainNode(this.ctx, { gain: now ? share : 0 })
        this.gate.connect(fresh).connect(input(name))
        this.sends.set(name, fresh)
        if (!now) this.ramp(fresh.gain, share)
      }
    }
  }

  /**
   * Hängt den Zug im Lauf an ein anderes Ziel. Beide Verbindungen zusammen sind dabei immer genau so laut wie eine: Nichts
   * knackt, nichts klingt doppelt.
   */
  route(target: AudioNode): void {
    if (this.link.target === target) return
    const old = this.link.node
    const node = new GainNode(this.ctx, { gain: 0 })
    this.gate.connect(node).connect(target)
    this.link = { node, target }
    this.ramp(node.gain, 1)
    this.ramp(old.gain, 0)
    this.fading.set(old, setTimeout(() => { this.fading.delete(old); this.drop(old) }, FADED_MS))
  }

  private drop(link: GainNode): void {
    this.gate.disconnect(link)
    link.disconnect()
  }

  /** Kurze Rampe statt Sprung, sonst knackst es. */
  private ramp(param: AudioParam, target: number): void {
    ramp(this.ctx, param, target)
  }

  peak(): number {
    let max = 0
    for (const meter of this.meters) {
      meter.getFloatTimeDomainData(this.buffer)
      for (const v of this.buffer) max = Math.max(max, Math.abs(v))
    }
    return max
  }

  dispose(): void {
    for (const timer of this.fading.values()) clearTimeout(timer)
    this.chain.dispose()
    for (const node of [this.tap, this.ducker, this.level, ...this.sends.values(), this.pan, this.gate, this.link.node, ...this.fading.keys(), this.split, ...this.meters]) node.disconnect()
    this.fading.clear()
    this.sends.clear()
  }
}
