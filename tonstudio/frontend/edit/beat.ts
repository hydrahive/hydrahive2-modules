// Rechnen für den Beatcomputer: dieselben Noten wie in der Pianorolle, nur nach Schritten und Zeilen gelesen. Reine
// Funktionen in der Form von noteList.ts.
//
// Jede Note im Pattern gehört zu genau einem Feld, auch wenn sie neben dem Raster liegt: zum nächstgelegenen Schritt.
// Kein Befehl rückt eine Note ans Raster. Swing und Verschiebung zählen hier nicht, sie wirken erst beim Abspielen.
import { seededRandom } from "../core/random"
import { PPQ } from "../core/time"
import type { GridRow, Note, NoteExtra, Pattern } from "../types"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"
import { addNote, eraseNotes, replaceNotes, TOP_PITCH } from "./noteEdits"
import type { NoteEdit, NoteSet } from "./noteList"
import { clamp, whole } from "./parts"

/** So viele Schritte bietet der Beatcomputer an. Das Format erlaubt mehr, solche Patterns bleiben, wie sie sind. */
export const MIN_STEPS = 8
export const MAX_STEPS = 64

const nothing = (pattern: Pattern): NoteEdit => ({ notes: pattern.notes, chosen: new Set() })
const isPitch = (pitch: number) => Number.isInteger(pitch) && pitch >= 0 && pitch <= TOP_PITCH
const isStep = (pattern: Pattern, step: number) => Number.isInteger(step) && step >= 0 && step < pattern.grid.steps

/** Dauer eines Schritts in Ticks, bei Triolen und ungeraden Takten eventuell gebrochen */
export const stepTicks = (pattern: Pattern): number => pattern.length / pattern.grid.steps

/** Anfang eines Schritts. Gerundet wird erst die Stelle, sonst liefe das Raster davon. `steps` selbst ist das Ende. */
export const stepTick = (pattern: Pattern, step: number): number => Math.round((step * pattern.length) / pattern.grid.steps)

/**
 * Nächstgelegener Schritt, genau in der Mitte der spätere (wie beim Quantisieren). Kurz vor dem Pattern-Ende bleibt es
 * der letzte: Dort liegt die Note. Außerhalb des Patterns −1, dort klingt nichts.
 */
export function stepOf(pattern: Pattern, tick: number): number {
  if (!(tick >= 0 && tick < pattern.length)) return -1
  const near = Math.floor(tick / stepTicks(pattern))
  let best = Math.max(0, near - 1)
  for (let step = best + 1; step <= near + 1; step++) {
    if (Math.abs(stepTick(pattern, step) - tick) <= Math.abs(stepTick(pattern, best) - tick)) best = step
  }
  return Math.min(best, pattern.grid.steps - 1)
}

/** Alle Noten eines Feldes, auch die neben dem Raster */
export const cellNotes = (pattern: Pattern, step: number, pitch: number): Note[] =>
  (isStep(pattern, step) ? pattern.notes.filter((n) => n[2] === pitch && stepOf(pattern, n[0]) === step) : [])

/**
 * Schaltet ein Feld ein oder ändert seinen Anschlag. Liegt dort schon etwas, bleibt es an seiner Stelle: Die lauteste
 * Note bekommt den Anschlag, die übrigen (Vorschläge) behalten ihr Verhältnis dazu. Eine neue Note dauert einen Schritt.
 */
export function setStep(pattern: Pattern, step: number, pitch: number, velocity: number): NoteEdit {
  if (!isStep(pattern, step) || !isPitch(pitch) || !Number.isFinite(velocity)) return nothing(pattern)
  const loud = clamp(whole(velocity), 1, 127)
  const there = cellNotes(pattern, step, pitch)
  if (there.length === 0) {
    if (pattern.notes.length >= LIMITS.notes) throw new EditError("notes", LIMITS.notes)
    const tick = stepTick(pattern, step)
    return addNote(pattern, [tick, Math.max(1, stepTick(pattern, step + 1) - tick), pitch, loud])
  }
  const top = there.reduce((most, n) => Math.max(most, n[3]), 1)
  return replaceNotes(pattern, new Set(there), (n) => withVelocity(n, (n[3] * loud) / top))
}

/** Leert ein Feld, auch von Noten neben dem Raster: Gelöscht wird, was dort zu sehen ist. */
export const clearStep = (pattern: Pattern, step: number, pitch: number): NoteEdit =>
  eraseNotes(pattern, new Set(cellNotes(pattern, step, pitch)))

/** Dieselbe Note mit anderem Anschlag. Der Zusatz bleibt, ohne Unterschied auch das Objekt. */
function withVelocity(note: Note, velocity: number): Note {
  const next = clamp(whole(velocity), 1, 127)
  if (next === note[3]) return note
  const copy: Note = [...note]
  copy[3] = next
  return copy
}

/**
 * Setzt Wahrscheinlichkeit `p`, Wirbel `r` und Verschiebung `s` der genannten Noten. Was nicht angegeben ist, bleibt.
 * Standardwerte (1, 1, 0) fallen weg, ein leerer Zusatz verschwindet ganz.
 */
export function setExtra(pattern: Pattern, notes: NoteSet, extra: NoteExtra): NoteEdit {
  return replaceNotes(pattern, notes, (note) => {
    const old = note[4] ?? {}
    const p = clamp(finite(extra.p) ?? old.p ?? 1, 0, 1)
    const r = clamp(whole(finite(extra.r) ?? old.r ?? 1), 1, 8)
    const s = clamp(whole(finite(extra.s) ?? old.s ?? 0), -MAX_TICK, MAX_TICK)
    if (p === (old.p ?? 1) && r === (old.r ?? 1) && s === (old.s ?? 0)) return note
    const next: NoteExtra = { ...(p !== 1 && { p }), ...(r !== 1 && { r }), ...(s !== 0 && { s }) }
    const [tick, duration, pitch, velocity] = note
    return Object.keys(next).length > 0 ? [tick, duration, pitch, velocity, next] : [tick, duration, pitch, velocity]
  })
}
const finite = (value: number | null | undefined) => (Number.isFinite(value) ? value as number : undefined)

export interface RowChange {
  mute?: boolean
  solo?: boolean
  /** `null`: Es gilt wieder der Swing des Rasters. 0 heißt dagegen gerade, auch wenn das Raster swingt. */
  swing?: number | null
}

/**
 * Stellt eine Zeile ein. Was nicht angegeben ist, bleibt. Was nichts sagt, fällt weg, auch die leere Zeile und das leere
 * `rows`: So bleibt ein Song nach Hin und Zurück derselbe.
 */
export function setRow(pattern: Pattern, pitch: number, change: RowChange): Pattern {
  if (!isPitch(pitch)) return pattern
  const { rows = {}, ...grid } = pattern.grid
  const old: GridRow = rows[pitch] ?? {}
  const mute = change.mute ?? old.mute ?? false
  const solo = change.solo ?? old.solo ?? false
  const own = change.swing === null ? undefined : finite(change.swing) ?? old.swing
  const swing = own === undefined ? undefined : clamp(own, 0, 1)
  if (mute === (old.mute ?? false) && solo === (old.solo ?? false) && swing === old.swing) return pattern
  const { [String(pitch)]: _old, ...others } = rows
  const row: GridRow = { ...(mute && { mute }), ...(solo && { solo }), ...(swing !== undefined && { swing }) }
  const next = Object.keys(row).length > 0 ? { ...others, [pitch]: row } : others
  return { ...pattern, grid: Object.keys(next).length > 0 ? { ...grid, rows: next } : grid }
}

/**
 * Ändert Schrittzahl, Swing und Länge. Die Noten bleiben liegen, auch hinter einem kürzeren Ende: Dort klingen sie
 * nicht, sind aber wieder da, sobald das Pattern länger wird. Ein Schritt dauert immer mindestens einen Tick.
 */
export function setGrid(pattern: Pattern, change: { steps?: number; swing?: number; length?: number }): Pattern {
  const { grid } = pattern
  const wanted = finite(change.steps)
  const steps = wanted === undefined || wanted === grid.steps ? grid.steps : clamp(whole(wanted), MIN_STEPS, MAX_STEPS)
  const swing = clamp(finite(change.swing) ?? grid.swing, 0, 1)
  const long = whole(finite(change.length) ?? pattern.length)
  if (long > MAX_TICK) throw new EditError("ticks", MAX_TICK)
  const length = long === pattern.length && steps === grid.steps ? long : Math.max(long, steps)
  if (steps === grid.steps && swing === grid.swing && length === pattern.length) return pattern
  return { ...pattern, length, grid: { ...grid, steps, swing } }
}

// ── Variante und Füller ──────────────────────────────────────────────────────
// Beide kennen nur die Schlagzeug-Belegung nach GM, andere Patterns lassen sie in Ruhe. Ein Schlag ist ein Viertel.

const SNARE = 38
const CLOSED_HAT = 42
const OPEN_HAT = 46
const KICKS: ReadonlySet<number> = new Set([35, 36])
const SNARES: ReadonlySet<number> = new Set([SNARE, 40])
const HATS: ReadonlySet<number> = new Set([CLOSED_HAT, 44, OPEN_HAT])
const RIDES: ReadonlySet<number> = new Set([51, 53, 59])
/** Vom hohen zum tiefen Tom */
const TOMS = [50, 48, 47, 45, 43, 41]
/** Bis zu diesem Anschlag ist ein Snare-Schlag eine Geisternote */
const GHOST = 50
const ACCENT = 127

/** Neue Noten nur, solange der Song sie fassen kann */
function added(notes: Note[], chosen: Set<Note>): NoteEdit {
  if (notes.length > LIMITS.notes) throw new EditError("notes", LIMITS.notes)
  return { notes, chosen }
}

/**
 * Wandelt einen Beat ab, `amount` von 0 (nichts) bis 1 (viel). Bassdrum und Snare auf den Schlägen bleiben dieselben
 * Noten, daneben fällt keine davon weg außer Geisternoten. Hi-Hats kommen, gehen, öffnen sich oder wirbeln, Geisternoten
 * kommen und gehen, der Anschlag schwankt. Akzente bleiben. Derselbe Startwert ergibt dasselbe. Ausgewählt ist das Neue.
 */
export function variation(pattern: Pattern, seed: number, amount: number): NoteEdit {
  const much = clamp(amount, 0, 1)
  if (pattern.kind !== "drums" || pattern.notes.length === 0 || much === 0) return nothing(pattern)
  const random = seededRandom(seed)
  const step = stepTicks(pattern)
  const near = Math.min(step / 2, PPQ / 8)
  const onBeat = (tick: number) => Math.abs(tick - Math.round(tick / PPQ) * PPQ) <= near
  const hats = new Map<number, number>()
  const drums = new Set<number>()
  let rides = false
  for (const [tick, , pitch] of pattern.notes) {
    const at = stepOf(pattern, tick)
    if (HATS.has(pitch)) hats.set(at, (hats.get(at) ?? 0) + 1)
    if (KICKS.has(pitch) || SNARES.has(pitch)) drums.add(at)
    if (RIDES.has(pitch)) rides = true
  }

  const notes: Note[] = []
  const chosen = new Set<Note>()
  let changed = false
  for (const note of pattern.notes) {
    // Immer gleich viele Würfe je Note: Mehr `amount` baut denselben Einfall aus, statt einen anderen zu bringen.
    const [drop, turn, loud] = [random(), random(), random()]
    const [tick, , pitch, velocity] = note
    const at = stepOf(pattern, tick)
    const hat = HATS.has(pitch)
    const drum = KICKS.has(pitch) || SNARES.has(pitch)
    if (at < 0 || velocity === ACCENT || (drum && onBeat(tick))) {
      notes.push(note)
      continue
    }
    const ghost = SNARES.has(pitch) && velocity <= GHOST
    if ((hat && !onBeat(tick) && drop < much * 0.3) || (ghost && drop < much * 0.4)) {
      changed = true
      continue
    }
    const reach = much * (drum && !ghost ? 10 : 28)
    let next = withVelocity(note, clamp(velocity + (loud * 2 - 1) * reach, 1, ghost ? GHOST : ACCENT - 1))
    if (pitch === CLOSED_HAT && !onBeat(tick) && turn < much * 0.15 && hats.get(at) === 1) {
      next = [...next]
      next[2] = OPEN_HAT
    } else if (hat && turn > 1 - much * 0.15 && note[4]?.r === undefined) {
      next = [next[0], next[1], next[2], next[3], { ...note[4], r: 2 }]
    }
    notes.push(next)
    if (next === note) continue
    changed = true
    chosen.add(next)
  }

  // Feine Raster haben mehr freie Felder, sollen aber nicht voller werden.
  const chance = much * Math.min(1, step / (PPQ / 4))
  for (let at = 0; at < pattern.grid.steps; at++) {
    const [hat, ghost, loud] = [random(), random(), random()]
    const tick = stepTick(pattern, at)
    const length = Math.max(1, stepTick(pattern, at + 1) - tick)
    const fresh: Note[] = []
    if (!rides && !hats.has(at) && hat < chance * 0.25) fresh.push([tick, length, CLOSED_HAT, 45 + Math.floor(loud * 40)])
    if (!drums.has(at) && !onBeat(tick) && ghost < chance * 0.15) fresh.push([tick, length, SNARE, 20 + Math.floor(loud * 25)])
    for (const note of fresh) {
      notes.push(note)
      chosen.add(note)
      changed = true
    }
  }
  return changed ? added(notes, chosen) : nothing(pattern)
}

/**
 * Baut einen Übergang in den letzten Schlag oder die letzten zwei, höchstens in die halbe Länge. Snare, Toms und Hi-Hat
 * machen dort Platz für einen Lauf, der lauter wird. Bassdrum, Becken und alles davor bleiben dieselben Noten. Derselbe
 * Startwert ergibt dasselbe. Ausgewählt ist der Lauf.
 */
export function fill(pattern: Pattern, seed: number): NoteEdit {
  const random = seededRandom(seed)
  const reach = Math.min(PPQ * (random() < 0.5 ? 1 : 2), pattern.length / 2)
  if (pattern.kind !== "drums" || reach < 2) return nothing(pattern)
  // Der Lauf liegt auf dem Raster, vom Ende her gezählt. Grobe Raster werden geteilt, sehr feine zusammengefasst.
  let step = stepTicks(pattern)
  while (step > Math.min(reach, PPQ) / 2) step /= 2
  while (step < PPQ / 8 && step * 2 <= reach / 2) step *= 2
  const count = Math.floor(reach / step + 1e-6)
  const place = (index: number) => Math.round(pattern.length - (count - index) * step)

  const from = place(0)
  const cleared = (pitch: number) => SNARES.has(pitch) || HATS.has(pitch) || TOMS.includes(pitch)
  const notes = pattern.notes.filter((n) => n[0] < from || n[0] >= pattern.length || !cleared(n[2]))
  // Eine Note knapp vor dem Lauf bleibt. Derselbe Ton direkt danach klänge wie ein Stolperer.
  const early = new Set(notes.filter((n) => n[0] < from && n[0] > from - step / 2).map((n) => n[2]))
  const style = Math.floor(random() * 3)      // Snare, Toms abwärts, erst Snare und dann Toms
  const chosen = new Set<Note>()
  for (let i = 0; i < count; i++) {
    const [rest, loud, roll] = [random(), random(), random()]
    // Der letzte Platz ist immer besetzt, er führt in die Eins.
    if (i > 0 && i < count - 1 && rest < 0.2) continue
    const way = i / Math.max(1, count - 1)
    const snare = style === 0 || (style === 2 && way < 0.5)
    const pitch = snare ? SNARE : TOMS[Math.min(TOMS.length - 1, Math.floor(way * TOMS.length))]
    if (i === 0 && early.has(pitch)) continue
    const tick = place(i)
    const values = [tick, Math.max(1, place(i + 1) - tick), pitch, Math.round(70 + way * 45 + loud * 10)] as const
    const note: Note = roll < 0.15 && step >= PPQ / 4 ? [...values, { r: 2 }] : [...values]
    notes.push(note)
    chosen.add(note)
  }
  return added(notes, chosen)
}
