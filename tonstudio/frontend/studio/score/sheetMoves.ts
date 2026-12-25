// Der Weg eines Zugs auf dem Blatt: gleich gerechnet für die Vorschau und für die Änderung beim Loslassen. Reine Funktionen.
import { changeNote, replaceNotes } from "../../edit/noteEdits"
import type { NoteEdit, NoteSet } from "../../edit/noteList"
import type { Tonality } from "../../score/spelling"
import { drumMoved } from "../../score/staves"
import type { MidiTrack, Pattern } from "../../types"
import { applyDrag } from "../piano/noteDrag"
import { patternScale } from "./sheetEdits"
import { sounds } from "./sheetRange"

export interface Move {
  ticks: number
  /** Leiterstufen, mit `chromatic` Halbtöne, beim Schlagzeug Linien mit Klang */
  steps: number
  chromatic: boolean
}

/** Verschiebt die Noten. Die Reihenfolge im Pattern bleibt, darum passt jede neue Note zu der alten am selben Platz. */
export function moveOnSheet(pattern: Pattern, notes: NoteSet, { ticks, steps, chromatic }: Move, { transpose, instrument: { drums } }: MidiTrack, tonality: Tonality): NoteEdit {
  if (!drums) {
    const go = (pitch: number) => applyDrag(pattern, notes, { kind: "move", ticks, pitch, scale: chromatic || pitch === 0 ? undefined : patternScale(tonality, transpose) })
    let way = steps, edit = go(way)
    // Transponiert läge der Ton sonst außerhalb und verschwände: Alle halten vorher an.
    while (way !== 0 && [...edit.chosen].some((n) => !sounds(n[2], transpose))) edit = go(way -= Math.sign(way))
    return edit
  }
  /** Alle gehen gleich weit: Stößt ein Klang an den Rand, halten alle an. */
  let by = steps
  const target = (pitch: number) => { const next = drumMoved(pitch + transpose, by); return next === null || next - transpose < 0 || next - transpose > 127 ? null : next - transpose }
  while (by !== 0 && [...notes].some((n) => target(n[2]) === null)) by -= Math.sign(by)
  return replaceNotes(pattern, notes, (n) => changeNote(n, n[0] + ticks, n[1], target(n[2]) ?? n[2]))
}
