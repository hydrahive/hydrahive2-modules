// Kleine Helfer für Regler im Klangweg. Laufen live und offline gleich.
/** So lange dauert eine Rampe oder Überblendung. Ein Sprung würde knacken. */
export const RAMP_S = 0.015
/** Danach ist eine Überblendung sicher vorbei. */
export const FADED_MS = 100

export const dbToGain = (db: number): number => (db <= -60 ? 0 : 10 ** (db / 20))

/** Kurze Rampe vom jetzigen Wert zum Ziel */
export function ramp(ctx: BaseAudioContext, param: AudioParam, target: number, seconds = RAMP_S): void {
  const now = ctx.currentTime
  param.cancelScheduledValues(now)
  param.setValueAtTime(param.value, now)
  param.linearRampToValueAtTime(target, now + seconds)
}

/** So kurz nach dem Einbau ist ein Baustein noch nicht zu hören. */
const FRESH_S = 0.003

/** Ein Regler im Klangweg. Solange eine Automations-Kurve ihn führt, merkt er sich nur, wie er steht. */
export class Dial {
  readonly param: AudioParam
  private readonly ctx: BaseAudioContext
  private last: number
  private taken = false
  private gone = false
  private readonly born: number

  /** `start` steht schon im Baustein. */
  constructor(ctx: BaseAudioContext, param: AudioParam, start: number) {
    this.ctx = ctx
    this.param = param
    this.last = start
    this.born = ctx.currentTime
  }

  /** Eben erst entstanden, sein Baustein blendet noch ein: Er darf ohne Rampe auf seinen Wert springen. */
  get fresh(): boolean {
    return this.ctx.currentTime - this.born < FRESH_S
  }

  /** Sein Baustein blendet aus und wird abgebaut. Bis dahin ist er zu hören und bleibt deshalb, wie er ist. */
  retire(): void {
    this.gone = true
  }

  to(target: number): void {
    if (target === this.last) return
    this.last = target
    if (!this.taken) ramp(this.ctx, this.param, target)
  }

  /** Eine Kurve übernimmt und beginnt nach `seconds` bei `target`. Was vorher geplant war, gilt nicht mehr. */
  take(target: number, seconds: number): void {
    this.taken = true
    if (seconds > 0) return ramp(this.ctx, this.param, target, seconds)
    this.param.cancelScheduledValues(this.ctx.currentTime)
    this.param.setValueAtTime(target, this.ctx.currentTime)
  }

  /** Zurück auf die Einstellung */
  release(seconds: number): void {
    this.taken = false
    if (!this.gone) ramp(this.ctx, this.param, this.last, seconds)
  }

  /** Bleibt bis zur Uhrzeit `at` auf `value` und geht dann zurück. Ein Handgriff davor gilt sofort. */
  releaseAt(value: number, at: number, seconds: number): void {
    this.taken = false
    if (this.gone) return
    this.param.setValueAtTime(value, at)
    this.param.linearRampToValueAtTime(this.last, at + seconds)
  }
}

/** Stellt einen Wert nur, wenn er sich wirklich ändert. Der erste steht schon im Baustein. */
export function dial(ctx: BaseAudioContext, param: AudioParam, start: number): (target: number) => void {
  const knob = new Dial(ctx, param, start)
  return (target) => knob.to(target)
}

/** Beim Rendern vergeht keine echte Zeit: Zeitgeber träfen dort irgendeine Stelle. */
export const isOffline = (ctx: BaseAudioContext): boolean => "startRendering" in ctx
