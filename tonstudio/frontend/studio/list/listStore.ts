// Filter, Auswahl und Befehle der Liste. Noten stehen in derselben Auswahl wie in der Pianorolle, für Regler gibt es hier
// eine zweite. Jeder Befehl ist ein Schritt im Verlauf.
import { create } from "zustand"
import { PPQ } from "../../core/time"
import { BEND_CENTER, isNoteEvent, type EventField, type EventKind, type SongEvent } from "../../edit/eventFields"
import { matchesFilter, NO_FILTER, type EventFilter } from "../../edit/eventFilter"
import { addEvent, deleteEvents, sameKind, setField, shiftEvents, withPattern, type EventChoice, type EventEdit } from "../../edit/eventList"
import { standardValue } from "../../edit/lanes"
import type { MidiEvent, Note, Pattern } from "../../types"
import { editSong, useEditNotice } from "../blockActions"
import { chooseNotes, rememberChoice, useNoteSelection } from "../piano/noteSelection"
import { VELOCITY, type Roll } from "../piano/roll"
import { position, usePlayer } from "../player"
import { useStudio } from "../store"

interface ListState {
  filter: EventFilter
  /** „Nur Auswahl“ zeigt, was beim Einschalten gewählt war: Sonst schrumpfte die Liste mit jedem Klick. */
  only: { patternId: string; events: EventChoice } | null
  /** Die laufende Zeile bleibt im Bild. */
  follow: boolean
  /** Art des nächsten neuen Ereignisses */
  adding: EventKind
}
export const useEventList = create<ListState>()(() => ({ filter: NO_FILTER, only: null, follow: true, adding: "note" }))
export const setFilter = (change: Partial<EventFilter>): void => useEventList.setState(({ filter }) => ({ filter: { ...filter, ...change } }))

const NONE: ReadonlySet<MidiEvent> = new Set()
/** Gewählte Regler-Ereignisse */
export const useEventChoice = create<{ patternId: string; chosen: ReadonlySet<MidiEvent> }>()(() => ({ patternId: "", chosen: NONE }))
/** Auswahl zu einem Stand der Regler, für Rückgängig, wie `rememberChoice` bei Noten */
const choices = new WeakMap<readonly MidiEvent[], ReadonlySet<MidiEvent>>()

const patternNow = (id: string): Pattern | undefined => useStudio.getState().song?.patterns[id]
let choosing = false
let lastSong = useStudio.getState().song

/** Wählt genau diese Ereignisse. Was nicht im Pattern steht, bleibt draußen. */
export function chooseEvents(patternId: string, wanted: Iterable<SongEvent>): void {
  const notes: Note[] = [], events = new Set<MidiEvent>()
  for (const x of wanted) if (isNoteEvent(x)) notes.push(x); else events.add(x)
  choosing = true
  try { chooseNotes(patternId, notes) } finally { choosing = false }
  useEventChoice.setState({ patternId, chosen: events.size > 0 ? new Set(patternNow(patternId)?.events.filter((e) => events.has(e))) : NONE })
}

export function chosenEvents(patternId: string): Set<SongEvent> {
  const notes = useNoteSelection.getState(), events = useEventChoice.getState()
  return new Set<SongEvent>([...(events.patternId === patternId ? events.chosen : []), ...(notes.patternId === patternId ? notes.chosen : [])])
}

/** Ändert das Pattern und nimmt die Auswahl mit. `null`: Es blieb alles, wie es war. */
function change(label: string, patternId: string, tool: (pattern: Pattern) => EventEdit, chosen = chosenEvents(patternId)): EventEdit["changed"] | null {
  const { song } = useStudio.getState(), before = song?.patterns[patternId]
  if (!before) return null
  const was = chosenEvents(patternId)
  let edit: EventEdit | undefined
  editSong(label, (s) => withPattern(s, patternId, (edit = tool(before)).pattern))
  if (useStudio.getState().song === song || !edit) return null
  const { changed } = edit
  settleChoice(patternId, before, was, changed, [...chosen].flatMap((x) => { const now = changed.has(x) ? changed.get(x) : x; return now ? [now] : [] }))
  return changed
}
/** Nach einer Änderung am Pattern: wählt `next`, und Rückgängig bringt die alte Auswahl `was` zurück. */
export function settleChoice(patternId: string, before: Pattern, was: EventChoice, changed: EventEdit["changed"], next: Iterable<SongEvent>): void {
  const after = patternNow(patternId)
  if (!after) return
  keep(before, was)
  chooseEvents(patternId, next)
  keep(after, chosenEvents(patternId))
  // Die alten bleiben mit drin: Nach Rückgängig sind sie wieder da.
  useEventList.setState(({ only }) => (only?.patternId !== patternId ? {} : { only: { patternId, events: new Set([...only.events, ...[...changed].flatMap(([x, now]) => (now && only.events.has(x) ? [now] : []))]) } }))
}
function keep({ notes, events }: Pattern, chosen: EventChoice): void {
  rememberChoice(notes, new Set([...chosen].filter(isNoteEvent)))
  choices.set(events, new Set([...chosen].filter((x): x is MidiEvent => !isNoteEvent(x))))
}

/**
 * Eine Eingabe für alle `targets`, getippt in der Zeile von `x`. Songstellen rücken alle um denselben Weg, sonst fielen sie
 * aufeinander. Alles andere bekommt denselben Wert, aber nur Ereignisse derselben Art: Ein Anschlag ist kein Reglerwert.
 */
export const editCells = (patternId: string, targets: EventChoice, x: SongEvent, field: EventField, value: number): EventEdit["changed"] | null =>
  change("list_edit", patternId, (p) => (field === "tick" ? shiftEvents(p, targets, value - x[0]) : setField(p, sameKind(targets, x), field, value)))

export const removeEvents = (patternId: string, targets: EventChoice): void => void change("list_delete", patternId, (p) => deleteEvents(p, targets))

/** Abspielstelle im Pattern, `null` außerhalb des Blocks */
export function tickNow({ part, pattern, origin, loose }: Roll): number | null {
  const now = position()
  if (loose && usePlayer.getState().state === "playing") return null
  return now < part.tick_start || now >= part.tick_start + part.length ? null : (now - origin) % pattern.length
}

/** Legt an der Abspielstelle ein Ereignis an und wählt es. Zeigt der Filter es nicht, geht er aus. */
export function addHere(roll: Roll): SongEvent | null {
  const at = tickNow(roll), id = roll.part.pattern_id
  if (at === null) { useEditNotice.setState({ error: null, hint: "list_place", trackId: undefined }); return null }
  const { adding, filter } = useEventList.getState()
  const tick = Math.min(roll.pattern.length - 1, Math.round(at)), controller = /^cc\d+$/.test(filter.kind) ? Number(filter.kind.slice(2)) : 7
  const x: SongEvent = adding === "note" ? [tick, PPQ / 4, roll.track.instrument.drums ? 36 : 60, VELOCITY]
    : adding === "cc" ? [tick, "cc", controller, standardValue({ type: "cc", controller })] : [tick, adding, adding === "bend" ? BEND_CENTER : 0]
  let added: SongEvent | null = null
  change("list_add", id, (p) => {
    const result = addEvent(p, x)
    added = result?.added ?? null
    return { pattern: result?.pattern ?? p, changed: new Map() }
  }, new Set([x]))
  // Dort begann schon derselbe Ton: Dann ist er gemeint. Bei eingefrorenen Spuren steht er nicht im Pattern.
  const there = patternNow(id)
  if (!added || !there || !(isNoteEvent(added) ? there.notes.includes(added) : there.events.includes(added))) return null
  chooseEvents(id, [added])
  if (!matchesFilter(added, filter)) useEventList.setState({ filter: NO_FILTER })
  useEventList.setState({ only: null })
  return added
}

// Wer in der Pianorolle andere Noten wählt, meint die gewählten Regler nicht mehr mit.
useNoteSelection.subscribe(() => {
  if (!choosing && useStudio.getState().song === lastSong && useEventChoice.getState().chosen.size > 0) useEventChoice.setState({ chosen: NONE })
})
useStudio.subscribe(({ song }, { song: before }) => {
  lastSong = song
  const { patternId, chosen } = useEventChoice.getState()
  if (song === before || patternId === "") return
  const events = song?.id === before?.id ? song?.patterns[patternId]?.events : undefined
  if (song?.id !== before?.id) return useEventChoice.setState({ patternId: "", chosen: NONE })
  if (events === before?.patterns[patternId]?.events) return
  const wanted = choices.get(events ?? []) ?? chosen
  useEventChoice.setState({ chosen: wanted.size > 0 && events ? new Set(events.filter((e) => wanted.has(e))) : NONE })
})
