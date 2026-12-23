// Gezogene Formen für die Leisten unter der Pianorolle: Punkt, freie Hand, Linie, Kurve. Reine Funktionen.
//
// Jede Form füllt Rasterfelder lückenlos, jedes Feld bekommt einen Wert. Das erste Feld trägt genau den Wert am Anfang,
// das letzte genau den am Ende. Mit `step` 1 ist jeder Tick ein eigenes Feld.

export interface StrokePoint {
  /** Ab Pattern-Anfang, darf krumm sein oder außerhalb liegen */
  tick: number
  value: number
}

export type Stroke =
  | ({ kind: "point" } & StrokePoint)
  /** In der Reihenfolge der Mausbewegung. Geht die Hand zurück, gilt der spätere Wert. */
  | { kind: "free"; points: readonly StrokePoint[] }
  | { kind: "line"; from: StrokePoint; to: StrokePoint }
  /** `bend` von -1 bis 1: über 0 beschleunigt (erst langsam), unter 0 gebremst (erst schnell), 0 ist eine Linie */
  | { kind: "curve"; from: StrokePoint; to: StrokePoint; bend: number }

export interface Cells {
  /** Der unterste Tick im Feld `k`, gezählt ab dem ersten Feld der Form */
  startOf: (k: number) => number
  /** Das Feld, in dem ein Tick liegt. Außerhalb der Form kleiner als 0 oder ab `values.length`. */
  indexOf: (tick: number) => number
  values: Float64Array
}

const EPS = 1e-6
/** So viele Felder hat eine Form höchstens. Darüber werden die Felder um ein Vielfaches breiter. */
const MAX_CELLS = 50_000

function ease(t: number, bend: number): number {
  const power = 1 + 3 * Math.min(1, Math.abs(bend) || 0)
  return bend >= 0 ? t ** power : 1 - (1 - t) ** power
}

/** `origin`: Abstand des Pattern-Anfangs zum Taktstrich, wie beim Quantisieren. Ohne gültigen Punkt kommt nichts. */
export function cellsOf(stroke: Stroke, step: number, origin = 0): Cells | undefined {
  const given = stroke.kind === "point" ? [stroke] : stroke.kind === "free" ? stroke.points : [stroke.from, stroke.to]
  const points = given.filter((p) => Number.isFinite(p.tick) && Number.isFinite(p.value))
  if (points.length === 0 || (stroke.kind !== "free" && points.length < given.length)) return undefined

  let [low, high] = [Infinity, -Infinity]
  for (const { tick } of points) {
    low = Math.min(low, tick)
    high = Math.max(high, tick)
  }
  const shift = Number.isFinite(origin) ? origin : 0
  let width = Number.isFinite(step) ? Math.max(1, step) : 1
  width *= Math.max(1, Math.ceil(((high - low) / width + 2) / MAX_CELLS))
  const cell = (tick: number) => Math.floor((tick + shift) / width + EPS)
  const first = cell(low)
  const values = new Float64Array(cell(high) - first + 1)

  if (stroke.kind === "line" || stroke.kind === "curve") {
    const [a, b] = stroke.from.tick <= stroke.to.tick ? [stroke.from, stroke.to] : [stroke.to, stroke.from]
    const bend = stroke.kind === "curve" ? stroke.bend : 0
    const last = values.length - 1
    for (let k = 0; k <= last; k++) values[k] = a.value + (b.value - a.value) * ease(k / last, bend)
    // Alles in einem Feld: Es gilt die Stelle, an der die Maus jetzt steht.
    if (last === 0) values[0] = stroke.to.value
  } else {
    let from = cell(points[0].tick) - first
    let value = points[0].value
    values[from] = value
    // Schnelle Bewegungen überspringen Felder, dazwischen läuft der Strich gerade.
    for (const point of points) {
      const to = cell(point.tick) - first
      const by = to < from ? -1 : 1
      for (let k = from + by; k !== to + by && from !== to; k += by) {
        values[k] = value + ((point.value - value) * (k - from)) / (to - from)
      }
      values[to] = point.value
      from = to
      value = point.value
    }
  }
  // „+ 0“ macht aus -0 eine 0.
  return { startOf: (k) => Math.ceil((first + k) * width - shift - EPS) + 0, indexOf: (tick) => cell(tick) - first, values }
}
