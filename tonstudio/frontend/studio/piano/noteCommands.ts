// Befehle für die Noten des geöffneten Blocks, gleich für Menüs und Tasten. Gerechnet wird in edit/quantize.ts und
// edit/noteTransform.ts. Jeder Befehl ist ein Schritt im Verlauf. Ohne Auswahl gilt er für alle Noten des Blocks.
import { PPQ } from "../../core/time"
import { withNotes, type NoteEdit, type NoteSet, type NoteTool } from "../../edit/noteList"
import { equalLengths, invertNotes, legatoNotes, mirrorNotes, removeDoubles, transposeNotes } from "../../edit/noteTransform"
import { applyGroove, grooveOf, humanizeNotes, quantizeNotes, type GridPlace, type HumanizeOptions, type QuantizeOptions } from "../../edit/quantize"
import { isStatePart } from "../../edit/seamState"
import type { Pattern, Song } from "../../types"
import { editSong, useEditNotice } from "../blockActions"
import { useStudio } from "../store"
import { chooseNotes, rememberChoice, useNoteSelection } from "./noteSelection"
import { buildRoll, type Roll } from "./roll"

const OCTAVE = 12

/** Notenwerte in Ticks, von der Ganzen bis zum Vierundsechzigstel */
export const NOTE_VALUES = { "1/1": PPQ * 4, "1/2": PPQ * 2, "1/4": PPQ, "1/8": PPQ / 2, "1/16": PPQ / 4, "1/32": PPQ / 8, "1/64": PPQ / 16 } as const
export type NoteValue = keyof typeof NOTE_VALUES
export const GRID_KINDS = ["straight", "triplet", "dotted"] as const
export type GridKind = (typeof GRID_KINDS)[number]

/** Lage des Blocks zum Taktstrich. Gezählt wird ab dem Taktwechsel davor: Nach einem 7/8-Takt läge das Raster sonst schief. */
export function placeOf({ bars, part, pattern }: Roll): Required<GridPlace> {
  return { origin: 0 - bars[0].start, repeats: (part.offset % pattern.length) + part.length > pattern.length }
}

/** Die ausgewählten Noten dieses Blocks, ohne Auswahl `null` */
function picked(patternId: string): NoteSet | null {
  const { patternId: own, chosen } = useNoteSelection.getState()
  return own === patternId && chosen.size > 0 ? chosen : null
}

/**
 * Wendet ein Werkzeug an. Danach sind die geänderten Noten ausgewählt, wenn vorher eine Auswahl da war. `whole`: immer der
 * ganze Block. Ändert sich nichts, sagt das ein Hinweis.
 */
export function runNotes(label: string, { part: { pattern_id: id } }: Roll, tool: NoteTool, whole = false): void {
  const before = useStudio.getState().song
  if (!before?.patterns[id]) return
  const chosen = whole ? null : picked(id)
  let edit: NoteEdit | undefined
  editSong(label, (s) => {
    const pattern = s.patterns[id]
    edit = tool(pattern, chosen ?? new Set(pattern.notes))
    return withNotes(s, id, edit.notes)
  })
  const after = useStudio.getState().song
  if (after && after !== before) {
    if (!chosen || !edit) return
    rememberChoice(before.patterns[id].notes, chosen)
    rememberChoice(after.patterns[id].notes, edit.chosen)
    return chooseNotes(id, edit.chosen)
  }
  // Eingefroren oder zu viele Noten: Dazu steht schon etwas da.
  const { error, hint } = useEditNotice.getState()
  if (error === null && hint === null) useEditNotice.setState({ error: null, hint: "notes_same" })
}

// --- Umformen ---

export const TRANSFORMS = ["up", "down", "octave_up", "octave_down", "invert", "mirror", "legato"] as const
export type Transform = (typeof TRANSFORMS)[number]

export function transform(roll: Roll, what: Transform): void {
  if (what === "invert") runNotes("note_invert", roll, invertNotes)
  else if (what === "mirror") runNotes("note_mirror", roll, mirrorNotes)
  else if (what === "legato") runNotes("note_legato", roll, legatoNotes)
  else {
    const semitones = { up: 1, down: -1, octave_up: OCTAVE, octave_down: -OCTAVE }[what]
    runNotes("note_transpose", roll, (pattern, chosen) => transposeNotes(pattern, chosen, semitones))
  }
}

/** Gibt allen dieselbe Länge. `first`: die der ersten Note, bei einem Akkord die des tiefsten Tons */
export function sameLength(roll: Roll, length: NoteValue | "first"): void {
  runNotes("note_lengths", roll, (pattern, chosen) => {
    if (length !== "first") return equalLengths(pattern, chosen, NOTE_VALUES[length])
    let first = null
    for (const n of chosen) if (!first || n[0] < first[0] || (n[0] === first[0] && n[2] < first[2])) first = n
    return equalLengths(pattern, chosen, first?.[1] ?? NaN)
  })
}

/** So viele Noten nimmt „Doppelte entfernen“ weg. `chosen` leer: im ganzen Block */
export function countDoubles(pattern: Pattern, chosen?: NoteSet): number {
  const set = chosen && chosen.size > 0 ? chosen : new Set(pattern.notes)
  return pattern.notes.length - removeDoubles(pattern, set).notes.length
}

/** `whole`: im ganzen Block. Nach dem Quantisieren kann eine gewählte Note auf einer nicht gewählten liegen. */
export const dropDoubles = (roll: Roll, whole = false): void => runNotes("note_doubles", roll, removeDoubles, whole)

// --- Quantisieren ---

export interface GridChoice {
  value: NoteValue
  kind: GridKind
}
export const gridTicks = ({ value, kind }: GridChoice): number => NOTE_VALUES[value] * { straight: 1, triplet: 2 / 3, dotted: 3 / 2 }[kind]

export type QuantizeChoice = GridChoice & Required<Pick<QuantizeOptions, "strength" | "swing" | "starts" | "ends">>

export function quantize(roll: Roll, { value, kind, ...rest }: QuantizeChoice): void {
  const options = { ...rest, ...placeOf(roll), step: NOTE_VALUES[value], triplet: kind === "triplet", dotted: kind === "dotted" }
  runNotes("note_quantize", roll, (pattern, chosen) => quantizeNotes(pattern, chosen, options))
}

export interface GrooveSource {
  patternId: string
  track: string
  name: string
}

/** Patterns, von denen sich ein Groove übernehmen lässt: alle anderen mit Noten, jedes einmal */
export function grooveSources(song: Song, own: string): GrooveSource[] {
  const out = new Map<string, GrooveSource>()
  for (const track of song.tracks) {
    if (track.kind !== "midi") continue
    for (const { pattern_id: patternId } of track.parts) {
      const pattern = song.patterns[patternId]
      if (patternId === own || out.has(patternId) || !pattern?.notes.length) continue
      out.set(patternId, { patternId, track: track.name, name: pattern.name })
    }
  }
  return [...out.values()]
}

/** Übernimmt Einsatz und Anschlag aus einem anderen Pattern. Dessen Lage im Takt gibt sein erster Block im Song vor. */
export function takeGroove(roll: Roll, sourceId: string, grid: GridChoice, amount: { timing: number; velocity: number }): void {
  const { song } = useStudio.getState()
  if (!song) return
  for (const track of song.tracks) {
    if (track.kind !== "midi") continue
    const part = track.parts.find((p) => p.pattern_id === sourceId && !isStatePart(song.patterns, p))
    if (!part) continue
    const source = buildRoll(song, track, part)
    const groove = grooveOf(source.pattern, gridTicks(grid), placeOf(source).origin)
    return runNotes("note_groove", roll, (pattern, chosen) => applyGroove(pattern, chosen, groove, { ...amount, ...placeOf(roll) }))
  }
}

/** Jeder Aufruf würfelt neu, außer mit `seed`. */
export function humanize(roll: Roll, options: Omit<HumanizeOptions, "seed">, seed = Math.floor(Math.random() * 2 ** 31)): void {
  runNotes("note_humanize", roll, (pattern, chosen) => humanizeNotes(pattern, chosen, { ...options, seed }))
}
