// Tasten der Pianorolle. Sie gelten, solange der Fokus in ihr oder auf ihren Werkzeugen liegt. Die Blöcke der Zeitachse
// bleiben dann unberührt (useBlockKeys.ts).
import type { KeyboardEvent } from "react"
import { ZOOM_STEP } from "../timeline/controller"
import { chooseAllNotes, deleteNotes } from "./noteActions"
import { chooseNext, copyNotes, cutNotes, doubleNotes, glueChosen, nudge, pasteNotes, splitChosen, stretch } from "./noteKeyActions"
import { chosenNotes, clearNotes } from "./noteSelection"
import type { PianoController } from "./pianoController"
import { ROLL_TOOLS } from "./rollTool"

/** Eingaben und Auswahllisten haben eigene Tasten. */
const isTaken = (target: EventTarget) => target instanceof Element && target.closest("input, textarea, select, [role=menu]") !== null
const OCTAVE = 12

export function pianoKeys(e: KeyboardEvent, controller: PianoController): void {
  const { tool, lane } = controller
  const pressed = e.type === "keydown"
  if (tool.active || lane?.active) {
    if (pressed && e.key === "Escape") {
      tool.cancel()
      lane?.cancel()
    } else tool.hold({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })
    e.preventDefault()          // Alt öffnet sonst das Browsermenü
    e.stopPropagation()         // Strg+Z oder Leertaste nicht mitten im Zug
    return
  }
  if (!pressed || e.defaultPrevented || e.altKey || !controller.roll || isTaken(e.target)) return
  if (e.ctrlKey || e.metaKey ? withCtrl(e, controller) : plain(e, controller)) e.preventDefault()
}

/** `false`: Die Taste gehört uns nicht. */
function withCtrl(e: KeyboardEvent, c: PianoController): boolean {
  if (e.shiftKey) return false
  const letter = e.key.toLowerCase()
  if (letter === "a") chooseAllNotes(c.roll!.part.pattern_id)
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") stretch(c, e.key === "ArrowRight" ? 1 : -1)
  else if (letter === "v") {
    if (!e.repeat) pasteNotes(c)
  } else if (letter === "c" || letter === "x") {
    // Ohne ausgewählte Noten oder mit markiertem Text gilt die normale Zwischenablage des Browsers.
    if (chosenNotes().size === 0 || window.getSelection()?.isCollapsed === false) return false
    if (letter === "c") copyNotes()
    else if (!e.repeat) cutNotes()
  } else return false
  return true
}

function plain(e: KeyboardEvent, c: PianoController): boolean {
  const any = chosenNotes().size > 0
  const arrow = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[e.key]
  if (arrow) {
    const [time, pitch] = arrow
    if (time !== 0 && (!any || e.shiftKey)) chooseNext(c, time > 0 ? 1 : -1)
    else if (any) nudge(c, time, pitch * (e.shiftKey ? OCTAVE : 1))
    return true
  }
  const tool = ROLL_TOOLS[Number(e.key) - 1]
  if (tool) c.setTool(tool)
  else if (e.key === "Delete" || e.key === "Backspace") deleteNotes()
  else if (e.key === "Escape") {
    if (any) clearNotes()
    else c.setPen(false)
  } else if (e.key === "+" || e.key === "=") c.zoom(ZOOM_STEP)
  else if (e.key === "-") c.zoom(1 / ZOOM_STEP)
  else if (e.key === "0") c.fit()
  else return !e.shiftKey && letters(e.key.toLowerCase(), e.repeat, c)
  return true
}

function letters(letter: string, repeat: boolean, c: PianoController): boolean {
  const action = { b: () => c.setPen(!c.pen), d: () => doubleNotes(c), g: () => glueChosen(c), s: () => splitChosen(c) }[letter]
  if (action && !repeat) action()
  return action !== undefined
}
