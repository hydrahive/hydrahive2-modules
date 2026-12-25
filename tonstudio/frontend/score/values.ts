// Zerlegt eine Dauer in Notenwerte, die sich schreiben lassen: ganze Note bis Zweiunddreißigstel, punktiert oder als Triole. Alle Stellen
// zählen in Ticks ab dem Taktstrich. Reine Funktionen.
import { PPQ } from "../core/time"
import { groupOf, isCompound, SMALLEST, type ScoreBar } from "./bars"

export const VALUE_NAMES = ["whole", "half", "quarter", "eighth", "16th", "32nd"] as const
export type ValueName = (typeof VALUE_NAMES)[number]
/** Ticks je Notenwert ohne Punkt */
const TICKS = VALUE_NAMES.map((_, i) => (PPQ * 4) / 2 ** i)

export interface Value {
  at: number
  /** Klingende Länge in Ticks. In einer Triole kürzer, als der Notenwert sagt. */
  length: number
  name: ValueName
  dot: boolean
  triplet: boolean
}

/** Bereich, in dem drei Noten so lang sind wie sonst zwei */
export interface TripletRange {
  from: number
  to: number
}
/** Kleinster Schritt in einer Triole: ein Triolen-Sechzehntel */
export const TRIPLET_STEP = PPQ / 6

/** Notenwert mit genau dieser geschriebenen Länge, `null`: Es gibt keinen. */
function exact(ticks: number): Pick<Value, "name" | "dot"> | null {
  const plain = TICKS.indexOf(ticks), dotted = TICKS.indexOf((ticks * 2) / 3)
  return plain >= 0 ? { name: VALUE_NAMES[plain], dot: false } : dotted >= 0 && dotted < TICKS.length - 1 ? { name: VALUE_NAMES[dotted], dot: true } : null
}
const largest = (most: number, fits: (ticks: number) => boolean = () => true): number => TICKS.find((x) => x <= most && fits(x)) ?? SMALLEST

/** Länge des nächsten Werts ab `at`, wenn noch `left` Ticks zu schreiben sind. Man soll die Schläge des Takts erkennen. */
function step(bar: ScoreBar, at: number, left: number, rest: boolean): number {
  const group = groupOf(bar), inside = at % group, compound = isCompound(bar)
  if (inside === 0 && left >= group) {
    if (compound) {
      let length = group
      while (length * 2 <= left && exact(length * 2) && (!rest || at % (length * 2) === 0)) length *= 2
      return length
    }
    if (rest) return largest(left, (x) => at % x === 0)
    return exact(left) ? left : largest(left)
  }
  // Achtel, Viertel, Achtel: Die übliche Synkope innerhalb einer Hälfte bleibt eine Note.
  if (!rest && !compound && left === PPQ && inside === PPQ / 2 && (at - inside) % (PPQ * 2) === 0 && at - inside + PPQ * 2 <= bar.length) return left
  const most = Math.min(left, group - inside)
  if (!rest && exact(most) && (inside % (PPQ / 4) === 0 || most === SMALLEST)) return most
  return largest(most, (x) => inside % x === 0)
}

/** Schreibt `from` bis `to` außerhalb von Triolen. Beide sind Vielfache von `SMALLEST`. */
export function plainValues(bar: ScoreBar, from: number, to: number, rest: boolean): Value[] {
  const out: Value[] = []
  for (let at = from; at < to;) {
    const length = step(bar, at, to - at, rest)
    out.push({ at, length, triplet: false, ...exact(length)! })
    at += length
  }
  return out
}

/** Schreibt `from` bis `to` innerhalb einer Triole. Beide liegen auf `TRIPLET_STEP`, gezählt ab ihrem Anfang. */
export function tripletValues(from: number, to: number): Value[] {
  const out: Value[] = []
  for (let at = from; at < to;) {
    const left = to - at
    let length = left
    while (!exact((length * 3) / 2)) length -= TRIPLET_STEP
    out.push({ at, length, triplet: true, ...exact((length * 3) / 2)! })
    at += length
  }
  return out
}

/** Schreibt `from` bis `to`. Geteilt wird nur an Triolen, die mitten darin beginnen oder enden. `triplets` ist geordnet und überlappt sich nicht. */
export function writeSpan(bar: ScoreBar, triplets: readonly TripletRange[], from: number, to: number, rest: boolean): Value[] {
  const out: Value[] = []
  let at = from
  for (const range of triplets) {
    if (range.to <= from || range.from >= to || (range.from >= from && range.to <= to)) continue
    const [a, b] = [Math.max(from, range.from), Math.min(to, range.to)]
    if (a > at) out.push(...plainValues(bar, at, a, rest))
    out.push(...tripletValues(a - range.from, b - range.from).map((v) => ({ ...v, at: v.at + range.from })))
    at = b
  }
  return at < to ? [...out, ...plainValues(bar, at, to, rest)] : out
}
