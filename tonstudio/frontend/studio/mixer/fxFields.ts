// Werte der Effekte auf dem Regler: Weg ↔ Wert und der Wert mit Einheit. Frequenzen, Zeiten und Verhältnisse laufen
// logarithmisch, dB und Anteile gerade. Reine Funktionen.
import { GAIN_MIN } from "../trackEdits"

/** Kleinster, größter und Grundwert, wie in `RANGES` */
export type FieldRange = readonly [min: number, max: number, start: number]
type Unit = "hz" | "ms" | "s" | "db" | "percent" | "ratio" | "plain"
interface Field {
  unit: Unit
  /** Gerader Regler mit dieser Schrittweite. Fehlt sie, läuft er logarithmisch. */
  step?: number
  /** Der Betrag zählt, ein Plus davor führte in die Irre. */
  unsigned?: true
  /** Verschiebt die Kurve, damit sie bei 0 beginnen kann. Gilt wie `grid` nur dort. */
  shift?: number
  /** Feiner wird nicht gerundet. */
  grid?: number
}
const FIELDS = {
  freq: { unit: "hz" }, tone_hz: { unit: "hz" }, damping_hz: { unit: "hz" }, rate_hz: { unit: "hz" },
  q: { unit: "plain" }, ratio: { unit: "ratio" },
  attack_ms: { unit: "ms", shift: 5, grid: 0.1 }, release_ms: { unit: "ms" }, predelay_ms: { unit: "ms", shift: 5, grid: 0.1 }, depth_ms: { unit: "ms", shift: 2, grid: 0.01 }, length_s: { unit: "s" },
  gain_db: { unit: "db", step: 0.5 }, threshold_db: { unit: "db", step: 0.5 }, drive_db: { unit: "db", step: 0.5 },
  amount_db: { unit: "db", step: 0.5, unsigned: true }, ceiling_db: { unit: "db", step: 0.5 },
  mix: { unit: "percent", step: 0.01 }, feedback: { unit: "percent", step: 0.01 }, share: { unit: "percent", step: 0.01 },
} as const satisfies Record<string, Field>
export type FieldName = keyof typeof FIELDS

/** Stellen eines logarithmischen Reglers. Mehr gingen beim Runden auf drei Ziffern verloren, eine Pfeiltaste bliebe hängen. */
export const PLACES = 200

/** Drei gültige Ziffern, nie feiner als `grid` */
function tidy(value: number, grid: number): number {
  if (value <= 0) return 0
  const unit = Math.max(grid, 10 ** (Math.floor(Math.log10(value) + 1e-9) - 2))
  return Number((Math.round(value / unit) * unit).toFixed(3))
}

export interface Dial {
  min: number
  max: number
  step: number
  /** Wert → Stelle auf dem Regler */
  place(value: number): number
  /** Stelle → Wert */
  value(place: number): number
}
export function dialOf(name: FieldName, [min, max]: FieldRange): Dial {
  const { step, ...fine }: Field = FIELDS[name]
  const { shift = 0, grid = 0.001 } = min > 0 ? {} : fine
  if (step !== undefined) return { min, max, step, place: (v) => v, value: (p) => p }
  const [low, span] = [min + shift, Math.log((max + shift) / (min + shift))]
  return {
    min: 0, max: PLACES, step: 1,
    place: (v) => (Math.log((v + shift) / low) / span) * PLACES,
    value: (p) => Math.min(max, Math.max(min, tidy(low * Math.exp((p / PLACES) * span) - shift, grid))),
  }
}

/** „3,5 kHz“, „+4 dB“, „35 %“. `off`: Text für einen Pegel, der ganz abschaltet */
export function fieldText(name: FieldName, value: number, language: string, off?: string): string {
  const say = (v: number, signDisplay: "auto" | "exceptZero" = "auto") => Number(v.toPrecision(3)).toLocaleString(language, { maximumFractionDigits: 2, signDisplay })
  const { unit, unsigned }: Field = FIELDS[name]
  switch (unit) {
    case "hz": return value >= 1000 ? `${say(value / 1000)} kHz` : `${say(value)} Hz`
    case "db": return off !== undefined && value <= GAIN_MIN ? off : `${say(value, unsigned ? "auto" : "exceptZero")} dB`
    case "percent": return `${Math.round(value * 100)} %`
    case "ratio": return `${say(value)} : 1`
    case "plain": return say(value)
    default: return `${say(value)} ${unit}`
  }
}
