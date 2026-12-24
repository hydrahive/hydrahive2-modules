// Ein- und Ausblenden eines Audio-Clips, gleich für Wiedergabe und Render. Reichen beide zusammen über den Clip hinaus,
// treffen sie sich dort, wo sie gleich laut sind.

/** Alles in Sekunden, die Stellen ab Songanfang. Wird das Stück zugeschnitten, bleiben die Blenden, wo sie sind. */
export interface Fade {
  from: number
  to: number
  fadeIn: number
  fadeOut: number
  /** Überblendung mit einem anderen Klang: gebogen, damit beide zusammen in der Mitte nicht leiser werden */
  powerIn?: boolean
  powerOut?: boolean
}
/** So viele gerade Stücke bilden den Bogen nach */
const BOW = 16

/** Eckpunkte als [Songstelle, Lautstärke], dazwischen gerade */
export function fadePoints({ from, to, fadeIn, fadeOut, powerIn, powerOut }: Fade): [second: number, gain: number][] {
  const top = Math.min(1, (to - from) / (fadeIn + fadeOut))
  const bow = Array.from({ length: BOW - 1 }, (_, i) => (i + 1) / BOW)
  return [
    ...(fadeIn > 0 ? [[from, 0] as [number, number]] : []),
    ...(powerIn ? bow.map((x): [number, number] => [from + fadeIn * top * x, Math.sin((x * Math.PI) / 2) * top]) : []), [from + fadeIn * top, top],
    ...(fadeOut > 0 ? [[to - fadeOut * top, top]] as [number, number][] : []),
    ...(powerOut ? bow.map((x): [number, number] => [to - fadeOut * top * (1 - x), Math.cos((x * Math.PI) / 2) * top]) : []),
    ...(fadeOut > 0 ? [[to, 0]] as [number, number][] : []),
  ]
}

export function fadeAt(fade: Fade, second: number): number {
  const points = fadePoints(fade)
  const next = points.findIndex(([at]) => at > second)
  if (next < 0) return points[points.length - 1][1]
  if (next === 0) return points[0][1]
  const [[a, low], [b, high]] = [points[next - 1], points[next]]
  return low + ((high - low) * (second - a)) / (b - a)
}

/** Ab der Uhrzeit `start`, auch mitten in einer Blende. `timeOf`: Uhrzeit einer Songstelle */
export function planFade(param: AudioParam, fade: Fade, start: number, timeOf: (second: number) => number): void {
  const zero = timeOf(0)
  param.setValueAtTime(fadeAt(fade, start - zero), start)
  for (const [second, gain] of fadePoints(fade)) if (timeOf(second) > start) param.linearRampToValueAtTime(gain, timeOf(second))
}

/** Derselbe Verlauf. Wo der Clip endet, zählt ohne Ausblenden nicht. */
export function sameFade(a: Fade | undefined, b: Fade | undefined): boolean {
  if (a === b || !a || !b) return a === b
  const [x, y] = [fadePoints(a), fadePoints(b)]
  return x.length === y.length && x.every(([second, gain], i) => Math.abs(second - y[i][0]) < 1e-6 && Math.abs(gain - y[i][1]) < 1e-6)
}
