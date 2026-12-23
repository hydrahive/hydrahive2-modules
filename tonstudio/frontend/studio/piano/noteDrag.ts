// Ein Zug mit der Maus an Noten: dieselbe Rechnung für die Vorschau und für die Änderung beim Loslassen.
import { brushNotes, moveNotes, resizeNotes, type BrushStroke } from "../../edit/noteEdits"
import { placeChord } from "../../edit/chordTool"
import type { NoteEdit, NoteSet } from "../../edit/noteList"
import { moveInScale, type Scale } from "../../edit/scales"
import type { Note, Pattern } from "../../types"

export type NoteDrag =
  /** `pitch` in Halbtönen, mit `scale` in Leiterstufen */
  | { kind: "move" | "copy"; ticks: number; pitch: number; scale?: Scale }
  /** Anfang oder Ende ziehen */
  | { kind: "start" | "end"; ticks: number }
  | { kind: "brush"; stroke: BrushStroke }
  | { kind: "chord"; tick: number; length: number; pitches: readonly number[]; velocity: number }

/** Kürzer wird eine Note beim Ziehen nicht: ein Vierundsechzigstel. */
export const LEAST = 30
export const DRAG_CURSORS: Record<NoteDrag["kind"], string> =
  { move: "grabbing", copy: "copy", start: "ew-resize", end: "ew-resize", brush: "crosshair", chord: "crosshair" }

export function applyDrag(pattern: Pattern, chosen: NoteSet, drag: NoteDrag): NoteEdit {
  if (drag.kind === "brush") return brushNotes(pattern, drag.stroke)
  if (drag.kind === "chord") return placeChord(pattern, drag, drag.pitches)
  if ((drag.kind === "move" || drag.kind === "copy") && drag.scale) return moveSteps(pattern, chosen, drag, drag.scale)
  if (drag.kind === "move" || drag.kind === "copy") return moveNotes(pattern, chosen, drag, drag.kind === "copy")
  return resizeNotes(pattern, chosen, drag.ticks, drag.kind, LEAST)
}

/** Verschiebt in der Zeit und um Leiterstufen. Ohne Weg entsteht auch hier keine Kopie. */
function moveSteps(pattern: Pattern, chosen: NoteSet, { kind, ticks, pitch }: { kind: "move" | "copy"; ticks: number; pitch: number }, scale: Scale): NoteEdit {
  const later = moveNotes(pattern, chosen, { ticks, pitch: 0 })
  const moved = moveInScale({ ...pattern, notes: [...later.notes] }, later.chosen, scale, pitch)
  const copies = [...moved.chosen].filter((n) => !chosen.has(n))
  if (copies.length === 0) return { notes: pattern.notes, chosen }
  return kind === "move" ? moved : { notes: pattern.notes.concat(copies), chosen: new Set(copies) }
}

/** Was anders aussieht, solange die Maus gedrückt ist. Der Song bleibt bis zum Loslassen, wie er ist. */
export interface NotePreview {
  /** Noten des Patterns, die gerade nicht zu sehen sind */
  hidden: NoteSet
  /** Dafür, oder zusätzlich, diese */
  shown: readonly Note[]
}

/** Die nächste Note gleicher Tonhöhe, mit der sich `note` verbinden lässt */
export function nextSame(pattern: Pattern, note: Note): Note | null {
  let next: Note | null = null
  for (const n of pattern.notes) {
    if (n !== note && n[2] === note[2] && n[0] >= note[0] && (!next || n[0] < next[0])) next = n
  }
  return next
}
