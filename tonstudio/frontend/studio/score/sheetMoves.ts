// Der Weg eines Zugs auf dem Blatt: gleich gerechnet für die Vorschau und für die Änderung beim Loslassen. Reine Funktionen.
import { changeNote, replaceNotes, span, tickOf } from "../../edit/noteEdits"
import type { NoteEdit, NoteSet } from "../../edit/noteList"
import type { Tonality } from "../../score/spelling"
import { drumMoved } from "../../score/staves"
import type { MidiTrack, Part, Pattern } from "../../types"
import { applyDrag } from "../piano/noteDrag"
import { patternScale } from "./sheetEdits"

export interface Move {
  ticks: number
  /** Leiterstufen, mit `chromatic` Halbtöne, beim Schlagzeug Linien mit Klang */
  steps: number
  chromatic: boolean
}

/** Teil des Patterns, der in diesem Block zu sehen ist */
export function visibleRange({ offset, length }: Part, pattern: Pattern): [from: number, to: number] {
  const from = offset % pattern.length
  return from + length < pattern.length ? [from, from + length] : [0, pattern.length]
}

/** So viele ganze Rasterschritte, wie alle Noten im sichtbaren Teil bleiben */
export function fitTicks(ticks: number, step: number, notes: NoteSet, [from, to]: readonly [number, number]): number {
  const [first, last] = span([...notes], tickOf)
  let fitted = ticks
  while (fitted < 0 && first + fitted < from) fitted += step
  while (fitted > 0 && last + fitted >= to) fitted -= step
  return (ticks < 0 ? Math.min(0, fitted) : Math.max(0, fitted)) || 0
}

/** Verschiebt die Noten. Die Reihenfolge im Pattern bleibt, darum passt jede neue Note zu der alten am selben Platz. */
export function moveOnSheet(pattern: Pattern, notes: NoteSet, { ticks, steps, chromatic }: Move, { transpose, instrument: { drums } }: MidiTrack, tonality: Tonality): NoteEdit {
  if (!drums) return applyDrag(pattern, notes, { kind: "move", ticks, pitch: steps, scale: chromatic || steps === 0 ? undefined : patternScale(tonality, transpose) })
  /** Alle gehen gleich weit: Stößt ein Klang an den Rand, halten alle an. */
  let by = steps
  const target = (pitch: number) => { const next = drumMoved(pitch + transpose, by); return next === null || next - transpose < 0 || next - transpose > 127 ? null : next - transpose }
  while (by !== 0 && [...notes].some((n) => target(n[2]) === null)) by -= Math.sign(by)
  return replaceNotes(pattern, notes, (n) => changeNote(n, n[0] + ticks, n[1], target(n[2]) ?? n[2]))
}
