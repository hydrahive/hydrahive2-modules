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

/** Stellt einen Wert nur, wenn er sich wirklich ändert. Der erste steht schon im Baustein. */
export function dial(ctx: BaseAudioContext, param: AudioParam, start: number): (target: number) => void {
  let last = start
  return (target) => {
    if (target === last) return
    last = target
    ramp(ctx, param, target)
  }
}

/** Beim Rendern vergeht keine echte Zeit: Zeitgeber träfen dort irgendeine Stelle. */
export const isOffline = (ctx: BaseAudioContext): boolean => "startRendering" in ctx
