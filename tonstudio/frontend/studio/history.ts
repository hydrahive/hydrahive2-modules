// Verlauf für Rückgängig und Wiederholen. Ein Schritt merkt sich den ganzen Song. Das kostet wenig, weil unveränderte
// Teile dieselben Objekte bleiben (für die Antwort des Servers sorgt `keepSame` dafür).
import type { Song } from "../types"
import type { Mixing } from "./mixer/compare"

export const MAX_STEPS = 300
/** So lange Pause trennt zwei Handgriffe. Länger als die Verzögerung, nach der eine gehaltene Taste wiederholt. */
const KEY_PAUSE_MS = 1000
/** Bei der Maus nur so lang, dass ein Doppelklick ein Handgriff bleibt */
export const CLICK_PAUSE_MS = 500

export interface Step {
  /** Bezeichnung der Änderung, der Text dazu heißt `step_…` */
  label: string
  /** Der Song auf der anderen Seite des Schritts: davor beim Rückgängigmachen, danach beim Wiederholen */
  song: Song
  /** Geladener Mix-Stand und Vergleich auf derselben Seite */
  mixing: Mixing
  /** Änderungen mit demselben Schlüssel werden ein Schritt. */
  merge?: string
}

let grip = 0
let lastGrip = -Infinity

/** Beginn einer Bedienung (Maustaste, Taste, Eingabe). Nach einer Pause fängt damit ein neuer Schritt an. */
export function grab(pauseMs = KEY_PAUSE_MS): void {
  const now = Date.now()
  if (now - lastGrip > pauseMs) grip++
  lastGrip = now
}

/** Schlüssel für alles, was im selben Handgriff geschieht. Beim Ziehen darf die Hand beliebig lange ruhen. */
export function gripKey(what: string): string {
  lastGrip = Date.now()
  return `${what} ${grip}`
}

/** `compare`: Nummer des Vergleichs, wenn darin nur umgeschaltet wurde. Das ist höchstens am Anfang ein eigener Schritt. */
export function record(past: Step[], step: Step, compare?: number): Step[] {
  if (compare !== undefined && past.at(-1)?.mixing.compare?.id === compare) return past
  if (step.merge !== undefined && past.at(-1)?.merge === step.merge) return past
  return [...past.slice(1 - MAX_STEPS), step]
}

/** Geht einen Schritt von `from` nach `to`. `null`: Es gibt keinen. */
export function travel(song: Song, mixing: Mixing, from: Step[], to: Step[]): { song: Song; mixing: Mixing; from: Step[]; to: Step[] } | null {
  const step = from.at(-1)
  if (!step) return null
  grip++          // was danach kommt, ist ein eigener Schritt
  // Was der Server vergibt, gehört nicht zum Verlauf: Mit einer alten Version gäbe es beim Speichern einen Konflikt.
  const { id, format, format_version, version, created_at, updated_at } = song
  return {
    song: { ...step.song, id, format, format_version, version, created_at, updated_at },
    mixing: step.mixing,
    from: from.slice(0, -1),
    to: [...to, { label: step.label, song, mixing }],
  }
}

/**
 * Antwort des Servers mit den alten Objekten überall dort, wo der Inhalt gleich ist. Sonst läge nach jedem Speichern
 * der ganze Song noch einmal im Verlauf, und Zeitachse und Klangmotor rechneten alles neu. Ändert `fresh`.
 */
export function keepSame<T>(old: T, fresh: T): T {
  if (old === fresh) return old
  if (typeof old !== "object" || typeof fresh !== "object" || !old || !fresh || Array.isArray(old) !== Array.isArray(fresh)) return fresh
  const [a, b] = [old, fresh] as unknown as Record<string, unknown>[]
  const fields = Object.keys(b)
  let same = fields.length === Object.keys(a).length
  for (const field of fields) {
    b[field] = keepSame(a[field], b[field])
    if (b[field] !== a[field] || !Object.hasOwn(a, field)) same = false
  }
  return same ? old : fresh
}
