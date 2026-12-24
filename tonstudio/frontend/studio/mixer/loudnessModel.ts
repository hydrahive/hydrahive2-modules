// Lautheits-Anzeige: Werte als Text, Abweichung vom Ziel und übliche Zielwerte. Reine Funktionen.
export const TARGET_MIN = -40
export const TARGET_MAX = 0
export const TARGET_START = -14
/** Übliche Vorgaben in LUFS. Die Namen stehen in texts.ts: `loudness_target_<ID>`. */
export const TARGETS = { streaming: -14, podcast: -16, broadcast: -23 } as const
export type TargetId = keyof typeof TARGETS
export const TARGET_IDS = Object.keys(TARGETS) as TargetId[]
/** Eingestellte Vorgabe, `""`: eigener Wert */
export const targetId = (lufs: number): TargetId | "" => TARGET_IDS.find((id) => TARGETS[id] === lufs) ?? ""

/** So nah am Ziel gilt es als getroffen, in LU */
const CLOSE = 1
export interface Distance {
  kind: "none" | "hit" | "louder" | "quieter"
  /** Betrag in LU, auf Zehntel */
  lu: number
}
export function distanceTo(target: number, integrated: number): Distance {
  if (!Number.isFinite(integrated)) return { kind: "none", lu: 0 }
  const off = Math.round((integrated - target) * 10) / 10
  return { kind: Math.abs(off) <= CLOSE ? "hit" : off > 0 ? "louder" : "quieter", lu: Math.abs(off) }
}
/** Leiser gilt als still, wie bei der Gesamtlautheit. Ausklingende Filter lieferten sonst Werte wie -1168. */
const SILENT = -70
/** „-14,2“, bei Stille „–“ */
export const levelText = (value: number, language: string): string =>
  (Number.isFinite(value) && value >= SILENT ? (Math.round(value * 10) / 10 || 0).toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "–")
