// Was die Tasten der Pianorolle mit den ausgewählten Noten tun. Jede Taste ist ein Schritt im Verlauf, eine gehaltene oder
// mehrmals schnell gedrückte zusammen einer.
import { useAuthStore } from "@/features/auth/useAuthStore"
import { glueNotes, moveNotes, noteEnd, resizeNotes, span, splitNotes, tickOf } from "../../edit/noteEdits"
import type { NoteEdit, NoteSet } from "../../edit/noteList"
import { moveInScale } from "../../edit/scales"
import type { Note, Pattern } from "../../types"
import { useEditNotice } from "../blockActions"
import { grab } from "../history"
import { position, seek, usePlayer } from "../player"
import { change, deleteNotes } from "./noteActions"
import { LEAST } from "./noteDrag"
import { chooseNotes, chosenNotes } from "./noteSelection"
import type { PianoController } from "./pianoController"
import { noteOrder } from "./roll"

/** Kopierte Noten, gezählt ab der ersten. Nach einem Benutzerwechsel im selben Fenster ist die Ablage leer. */
let held: { notes: Note[]; length: number; owner: string | null } | null = null
const currentUser = () => useAuthStore.getState().username

/** Ändert sich nichts und steht noch keine Meldung da, sagt es ein Hinweis. */
function tell(changed: boolean): void {
  const { error, hint } = useEditNotice.getState()
  if (!changed && error === null && hint === null) useEditNotice.setState({ error: null, hint: "notes_same" })
}

/** Rasterschritt an der ersten ausgewählten Note */
function stepAt(c: PianoController, tick: number): number {
  const { from, to } = c.cellAt(tick)
  return Math.max(1, to - from)
}
/** Auswahl nach dem letzten Tastendruck. Wer andere Noten wählt, beginnt einen neuen Schritt, auch innerhalb einer Sekunde. */
let moving: NoteSet | null = null
let run = 0
function hold(what: string): string {
  if (chosenNotes() !== moving) run++
  return `${what}-${run}`
}
const inOrder = (): Note[] => [...chosenNotes()].sort((a, b) => a[0] - b[0] || a[2] - b[2])

/**
 * Verschiebt die Auswahl als ein Schritt im Verlauf, gehaltene Tasten zusammen als einer. `sound` bekommt die erste Note, wenn sich
 * ihre Tonhöhe geändert hat. `false`: Es hat sich nichts bewegt.
 */
export function pushNotes(patternId: string, tool: (pattern: Pattern) => NoteEdit, sound: (pitch: number, velocity: number) => void, label: "note_move" | "note_resize" = "note_move"): boolean {
  const [before] = inOrder()
  grab()
  const moved = change(label, patternId, tool, hold(label === "note_move" ? "note-nudge" : "note-stretch"))
  moving = chosenNotes()
  const [first] = inOrder()
  if (moved && first && first[2] !== before?.[2]) sound(first[2], first[3])
  return moved
}

/** Pfeile: `steps` Rasterschritte und `pitch` Halbtöne, beim Einrasten auf eine Tonleiter geht ein Halbton als Leiterstufe. Ans Ende stößt die Gruppe ganz oder gar nicht, sonst läge sie neben dem Raster. */
export function nudge(c: PianoController, steps: number, pitch: number): void {
  const group = inOrder()
  if (!c.roll || group.length === 0) return
  const ticks = steps * stepAt(c, group[0][0])
  if (group[group.length - 1][0] + ticks >= c.roll.pattern.length) return
  const chosen = chosenNotes()
  const scale = Math.abs(pitch) === 1 ? c.harmony.snap : null
  pushNotes(c.roll.part.pattern_id, (p) => (scale ? moveInScale(p, chosen, scale, pitch) : moveNotes(p, chosen, { ticks, pitch })), c.sound)
}

export function stretch(c: PianoController, steps: number): void {
  const [first] = inOrder()
  if (!c.roll || !first) return
  const chosen = chosenNotes()
  const ticks = steps * stepAt(c, first[0])
  grab()
  change("note_resize", c.roll.part.pattern_id, (p) => resizeNotes(p, chosen, ticks, "end", LEAST), hold("note-stretch"))
  moving = chosenNotes()
}

/** Ohne Auswahl die erste oder letzte Note, sonst die nächste in der Zeit. Sie erklingt und kommt ins Bild. */
export function chooseNext(c: PianoController, direction: 1 | -1): void {
  if (!c.roll) return
  const { notes } = noteOrder(c.roll.pattern)
  if (notes.length === 0) return
  const group = chosenNotes()
  const at = direction > 0 ? notes.findLastIndex((n) => group.has(n)) : notes.findIndex((n) => group.has(n))
  const next = group.size === 0 ? (direction > 0 ? 0 : notes.length - 1) : Math.min(notes.length - 1, Math.max(0, at + direction))
  const note = notes[next]
  chooseNotes(c.roll.part.pattern_id, [note])
  c.reveal(note)
  c.sound(note[2], note[3])
}

export function copyNotes(): boolean {
  const group = inOrder()
  if (group.length === 0) return false
  const [start] = span(group, tickOf)
  held = { notes: group.map((n) => { const copy: Note = [...n]; copy[0] -= start; return copy }), length: span(group, noteEnd)[1] - start, owner: currentUser() }
  return true
}
export function cutNotes(): void {
  if (copyNotes()) deleteNotes("note_cut")
}

/** Legt Noten ab `tick` dazu. Was hinter dem Pattern begänne, fällt weg, und wo derselbe Ton schon beginnt, bleibt er. */
function putNotes(pattern: Pattern, notes: readonly Note[], tick: number): NoteEdit {
  const taken = new Set(pattern.notes.map((n) => n[0] * 128 + n[2]))
  const added = notes.map((n): Note => { const copy: Note = [...n]; copy[0] += tick; return copy })
    .filter((n) => n[0] >= 0 && n[0] < pattern.length && !taken.has(n[0] * 128 + n[2]))
  return added.length === 0 ? { notes: pattern.notes, chosen: chosenNotes() } : { notes: pattern.notes.concat(added), chosen: new Set(added) }
}

/** Am Abspielstrich, eingerastet. Danach steht er im Stillstand dahinter: Noch einmal einfügen setzt fort. */
export function pasteNotes(c: PianoController): void {
  const clip = held?.owner === currentUser() ? held : null
  const at = c.playTick()
  if (!c.roll || !clip || at === null) return useEditNotice.setState({ error: null, hint: clip ? "notes_place" : "notes_clip" })
  const { from } = c.cellAt(at)
  const step = stepAt(c, from)
  const changed = change("note_paste", c.roll.part.pattern_id, (p) => putNotes(p, clip.notes, from))
  tell(changed)
  if (!changed || usePlayer.getState().state !== "stopped") return
  const { part } = c.roll
  const next = Math.round(position() - at + from + Math.ceil(clip.length / step) * step)
  if (next < part.tick_start + part.length) seek(next)
}

/** Dieselben Noten noch einmal, gleich dahinter auf dem Raster */
export function doubleNotes(c: PianoController): void {
  const group = inOrder()
  if (!c.roll || group.length === 0) return
  const [start] = span(group, tickOf)
  const step = stepAt(c, start)
  const length = Math.ceil((span(group, noteEnd)[1] - start) / step) * step
  tell(change("note_copy", c.roll.part.pattern_id, (p) => putNotes(p, group, length)))
}

export function glueChosen(c: PianoController): void {
  const chosen = chosenNotes()
  if (c.roll && chosen.size > 0) tell(change("note_glue", c.roll.part.pattern_id, (p) => glueNotes(p, chosen)))
}
/** Teilt die ausgewählten Noten am Abspielstrich. */
export function splitChosen(c: PianoController): void {
  const chosen = chosenNotes()
  const at = c.playTick()
  if (!c.roll || chosen.size === 0) return
  if (at === null) return useEditNotice.setState({ error: null, hint: "notes_place" })
  tell(change("note_split", c.roll.part.pattern_id, (p) => splitNotes(p, chosen, Math.round(at))))
}
