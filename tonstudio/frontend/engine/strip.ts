// Kanalzug einer Spur: Eingang → Lautstärke → Panorama → Stumm/Solo → Messpunkt → Summe.
// Nutzt nur BaseAudioContext, läuft also live und offline gleich.

const RAMP_S = 0.015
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
  private readonly split: ChannelSplitterNode
  private readonly meters: AnalyserNode[]
  private readonly buffer = new Float32Array(METER_SIZE)

  constructor(ctx: BaseAudioContext, output: AudioNode, s: StripSettings) {
    this.ctx = ctx
    this.input = new GainNode(ctx, { gain: dbToGain(s.gainDb) })
    this.pan = new StereoPannerNode(ctx, { pan: s.pan })
    this.gate = new GainNode(ctx, { gain: s.audible ? 1 : 0 })
    this.input.connect(this.pan).connect(this.gate).connect(output)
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
    for (const node of [this.input, this.pan, this.gate, this.split, ...this.meters]) node.disconnect()
  }
}
