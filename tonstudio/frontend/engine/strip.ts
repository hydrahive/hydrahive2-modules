// Kanalzug einer Spur, einer Gruppe oder der Summe: Eingang → Lautstärke → Panorama → Stumm/Solo → Messpunkt → Ziel.
// Nutzt nur BaseAudioContext, läuft also live und offline gleich.

const RAMP_S = 0.015
/** Danach ist eine Überblendung auf ein neues Ziel sicher vorbei. */
const ROUTED_MS = 100
const METER_SIZE = 2048

export interface StripSettings {
  gainDb: number
  pan: number
  audible: boolean
}

export function dbToGain(db: number): number {
  return db <= -60 ? 0 : 10 ** (db / 20)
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
  readonly input: GainNode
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
    this.input = new GainNode(ctx, { gain: dbToGain(s.gainDb) })
    this.pan = new StereoPannerNode(ctx, { pan: s.pan })
    this.gate = new GainNode(ctx, { gain: s.audible ? 1 : 0 })
    this.link = { node: new GainNode(ctx), target: output }
    this.input.connect(this.pan).connect(this.gate).connect(this.link.node).connect(output)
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

  set(s: StripSettings): void {
    this.ramp(this.input.gain, dbToGain(s.gainDb))
    this.ramp(this.pan.pan, s.pan)
    this.ramp(this.gate.gain, s.audible ? 1 : 0)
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
    this.fading.set(old, setTimeout(() => { this.fading.delete(old); this.drop(old) }, ROUTED_MS))
  }

  private drop(link: GainNode): void {
    this.gate.disconnect(link)
    link.disconnect()
  }

  /** Kurze Rampe statt Sprung, sonst knackst es. */
  private ramp(param: AudioParam, target: number): void {
    const now = this.ctx.currentTime
    param.cancelScheduledValues(now)
    param.setValueAtTime(param.value, now)
    param.linearRampToValueAtTime(target, now + RAMP_S)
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
    for (const node of [this.input, this.pan, this.gate, this.link.node, ...this.fading.keys(), this.split, ...this.meters]) node.disconnect()
    this.fading.clear()
  }
}
