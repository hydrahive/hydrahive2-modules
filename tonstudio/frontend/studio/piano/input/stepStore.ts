// Schritt-Eingabe: Zustand und Befehle, gleich für Maus und Tasten. Gerechnet wird in edit/stepInput.ts. Jede Eingabe
// ist ein Schritt im Verlauf, auch Pause und „Zurück“.
import { create } from "zustand"
import type { NoteEdit } from "../../../edit/noteList"
import { stepBack, stepCursor, stepNotes, stepRest, stepTie, type StepCursor, type StepEdit } from "../../../edit/stepInput"
import type { Note, Pattern } from "../../../types"
import { clearNotice, useEditNotice, type EditHint } from "../../blockActions"
import { useStudio } from "../../store"
import { change } from "../noteActions"
import { gridTicks, type GridChoice } from "../noteCommands"
import { VELOCITY } from "../roll"

export interface StepSettings extends GridChoice {
  velocity: number
}
interface StepState extends StepSettings {
  on: boolean
  /** Pattern, in das geschrieben wird */
  patternId: string
  cursor: StepCursor
  /** Tasten sammeln, statt jede sofort zu setzen */
  collect: boolean
  /** Gesammelte Tonhöhen, aufsteigend */
  chord: readonly number[]
  /** Zuletzt eingegebene Tonhöhe: Der nächste getippte Ton liegt ihr am nächsten. */
  last: number
}

const NO_CHORD: readonly number[] = []
export const useStep = create<StepState>()(() => ({
  on: false, patternId: "", cursor: stepCursor(0), value: "1/8", kind: "straight", velocity: VELOCITY, collect: false, chord: NO_CHORD, last: 60,
}))

const patternOf = (id: string): Pattern | undefined => useStudio.getState().song?.patterns[id]
/** Schreibstelle zu einem Stand der Noten. Führt Rückgängig oder Wiederholen dorthin zurück, gilt sie wieder. */
const places = new WeakMap<readonly Note[], StepCursor>()
/** Ein gekürztes Pattern zieht die Schreibstelle mit herein. */
const inside = (cursor: StepCursor, { length }: Pattern): StepCursor => (cursor.tick > length ? { ...cursor, tick: length } : cursor)

function settle(pattern: Pattern, cursor: StepCursor): void {
  const next = inside(cursor, pattern)
  places.set(pattern.notes, next)
  if (next !== useStep.getState().cursor) useStep.setState({ cursor: next })
}

useStudio.subscribe(({ song }, { song: before }) => {
  const { patternId, cursor } = useStep.getState()
  if (song === before || patternId === "") return
  if (song?.id !== before?.id) return useStep.setState({ on: false, patternId: "", cursor: stepCursor(0), chord: NO_CHORD })
  const pattern = song?.patterns[patternId]
  if (!pattern || pattern === before?.patterns[patternId]) return
  // Dieselben Noten, etwa nach einer neuen Länge: Die Stelle bleibt.
  const known = pattern.notes === before?.patterns[patternId]?.notes ? cursor : places.get(pattern.notes) ?? cursor
  settle(pattern, known)
})

/** Hinweis der Schritt-Eingabe. Er gilt nicht mehr, sobald die Schreibstelle woanders steht. */
const say = (hint: EditHint): void => useEditNotice.setState({ error: null, hint, trackId: undefined })
function unsay(): void {
  if (useEditNotice.getState().hint?.startsWith("step_")) clearNotice()
}

// --- Schreibstelle ---

/** Schaltet ein oder wechselt den Block. War die Schreibstelle bei diesen Noten schon einmal, geht es dort weiter, sonst bei `tick`. */
export function followStep(patternId: string, tick: number): void {
  const pattern = patternOf(patternId)
  if (!pattern || patternId === useStep.getState().patternId) return
  unsay()
  useStep.setState({ patternId, chord: NO_CHORD })
  settle(pattern, places.get(pattern.notes) ?? stepCursor(tick))
}
/** Schaltet ein. Die Schreibstelle steht bei `tick`. */
export function startStep(patternId: string, tick: number): void {
  if (!patternOf(patternId)) return
  // Ein anderer Block fängt neu an: „Zurück“ gälte sonst noch für die Eingaben im vorigen.
  const other = patternId !== useStep.getState().patternId
  useStep.setState({ on: true, patternId, chord: NO_CHORD, ...(other ? { cursor: stepCursor(0) } : {}) })
  placeStep(tick)
}
export function stopStep(): void {
  unsay()
  useStep.setState({ on: false, chord: NO_CHORD })
}
/** Setzt die Schreibstelle. „Zurück“ beginnt dort neu. */
export function placeStep(tick: number): void {
  const { patternId, cursor } = useStep.getState()
  const pattern = patternOf(patternId)
  if (!pattern) return
  unsay()
  const next = inside(stepCursor(tick), pattern)
  if (next.tick !== cursor.tick) settle(pattern, next)
}

export const pickStep = (settings: Partial<StepSettings>): void => useStep.setState(settings)
/** Schrittlänge in Ticks */
export const stepLength = (choice: GridChoice): number => gridTicks(choice)

// --- Eingeben ---

/** `false`: Es ging nicht. Der Grund steht als Hinweis da. */
function enter(label: string, tool: (pattern: Pattern, cursor: StepCursor, step: number) => StepEdit, reason?: EditHint): boolean {
  const { on, patternId, cursor, value, kind } = useStep.getState()
  const pattern = patternOf(patternId)
  if (!on || !pattern) return false
  const edit = tool(pattern, cursor, stepLength({ value, kind }))
  if (!edit.accepted) {
    const hint = label !== "note_step_back" && cursor.tick >= pattern.length ? "step_full" : reason
    if (hint) say(hint)
    return false
  }
  // Eine Pause ändert keine Note. Eine neue Liste macht sie trotzdem zu einem Schritt, der sich zurücknehmen lässt.
  const result: NoteEdit = { notes: edit.notes === pattern.notes ? [...edit.notes] : edit.notes, chosen: edit.chosen }
  if (!change(label, patternId, () => result)) return false          // eingefroren oder zu viele Noten
  places.set(pattern.notes, cursor)
  settle(patternOf(patternId)!, edit.cursor)
  return true
}

/** Setzt einen Ton oder Akkord an die Schreibstelle. */
export function enterNotes(pitches: readonly number[]): boolean {
  const { velocity } = useStep.getState()
  const done = enter("note_step", (p, c, step) => stepNotes(p, c, { pitches, step, velocity }))
  if (done) useStep.setState({ last: Math.max(...pitches) })
  return done
}
export const enterRest = (): boolean => enter("note_rest", stepRest)
/** Bindebogen: Die letzte Eingabe klingt einen Schritt länger. */
export const enterTie = (): boolean => enter("note_tie", stepTie, "step_tie")
export const enterBack = (): boolean => enter("note_step_back", stepBack, "step_back")

// --- Akkord sammeln ---

export function setCollect(collect: boolean): void {
  useStep.setState({ collect, chord: NO_CHORD })
}
/** Eine Taste der Klaviatur: setzt den Ton oder sammelt ihn. Noch einmal gedrückt fällt er wieder heraus. */
export function pressKey(pitch: number): void {
  const { on, collect, chord } = useStep.getState()
  if (!on) return
  if (!collect) return void enterNotes([pitch])
  useStep.setState({ chord: chord.includes(pitch) ? chord.filter((p) => p !== pitch) : [...chord, pitch].sort((a, b) => a - b) })
}
/** Ein getippter Ton: `tone` ist die Tonklasse, die Oktave ist die nächste zum letzten Ton. Liefert die Tonhöhe. */
export function typeTone(tone: number): number {
  const { last, chord } = useStep.getState()
  const near = chord.length > 0 ? chord[chord.length - 1] : last
  let pitch = near + ((((tone - near) % 12) + 18) % 12) - 6
  if (pitch < 0) pitch += 12
  if (pitch > 127) pitch -= 12
  pressKey(pitch)
  return pitch
}
/** Rückt die Schreibstelle um ganze Schritte. */
export function moveStep(steps: number): void {
  const { cursor } = useStep.getState()
  placeStep(Math.max(0, cursor.tick + steps * stepLength(useStep.getState())))
}
/** Setzt die gesammelten Töne zusammen. Passt der Akkord nicht mehr hinein, bleibt er gesammelt. */
export function enterChord(): boolean {
  const { on, chord } = useStep.getState()
  if (on && chord.length === 0) say("step_chord")
  if (!on || chord.length === 0 || !enterNotes(chord)) return false
  useStep.setState({ chord: NO_CHORD })
  return true
}
