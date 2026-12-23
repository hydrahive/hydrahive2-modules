// Tasten der Pianorolle. Sie gelten, solange der Fokus in ihr liegt, die Blöcke der Zeitachse bleiben dann unberührt.
import type { KeyboardEvent } from "react"
import { ZOOM_STEP } from "../timeline/controller"
import { chooseAllNotes, deleteNotes } from "./noteActions"
import { chosenNotes, clearNotes } from "./noteSelection"
import type { PianoController } from "./pianoController"

/** Eingaben und Auswahllisten haben eigene Tasten. */
const isTaken = (target: EventTarget) => target instanceof Element && target.closest("input, textarea, select, [role=menu]") !== null

export function pianoKeys(e: KeyboardEvent, controller: PianoController): void {
  const { tool, roll } = controller
  const pressed = e.type === "keydown"
  if (tool.active) {
    if (pressed && e.key === "Escape") tool.cancel()
    else tool.hold({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })
    e.preventDefault()          // Alt öffnet sonst das Browsermenü
    e.stopPropagation()         // Strg+Z oder Leertaste nicht mitten im Zug
    return
  }
  if (!pressed || e.defaultPrevented || e.altKey || !roll || isTaken(e.target)) return
  const letter = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (letter !== "a" || e.shiftKey) return
    chooseAllNotes(roll.part.pattern_id)
  } else if (e.key === "Delete" || e.key === "Backspace") deleteNotes()
  else if (e.key === "Escape") {
    if (chosenNotes().size > 0) clearNotes()
    else controller.setPen(false)
  } else if (letter === "b" && !e.shiftKey) {
    if (!e.repeat) controller.setPen(!controller.pen)
  } else if (e.key === "+" || e.key === "=") controller.zoom(ZOOM_STEP)
  else if (e.key === "-") controller.zoom(1 / ZOOM_STEP)
  else if (e.key === "0") controller.fit()
  else return
  e.preventDefault()
}
