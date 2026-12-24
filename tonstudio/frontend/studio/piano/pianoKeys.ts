// Tasten der Pianorolle. Sie gelten, solange der Fokus in ihr oder auf ihren Werkzeugen liegt. Die Blöcke der Zeitachse
// bleiben dann unberührt (useBlockKeys.ts).
import type { KeyboardEvent } from "react"
import { ZOOM_STEP } from "../timeline/controller"
import { chooseAllNotes, deleteNotes } from "./noteActions"
import { chooseNext, copyNotes, cutNotes, doubleNotes, glueChosen, nudge, pasteNotes, splitChosen, stretch } from "./noteKeyActions"
import { enterBack, enterChord, enterRest, enterTie, moveStep, typeTone, useStep } from "./input/stepStore"
import { chosenNotes, clearNotes } from "./noteSelection"
import type { PianoController } from "./pianoController"
import { ROLL_TOOLS } from "./rollTool"
import { openWindow } from "./toolWindows"

/** Eingaben und Auswahllisten haben eigene Tasten. */
const isTaken = (target: EventTarget) => target instanceof Element && target.closest("input, textarea, select, [role=menu]") !== null
/** Häkchen und Regler brauchen keine Buchstaben: Nach einem Klick darauf geht das Tippen der Schritt-Eingabe weiter. */
const typesOn = ({ key, target }: KeyboardEvent) =>
  /^([a-z]|Enter)$/i.test(key) && target instanceof Element && target.closest("input[type=checkbox], input[type=range]") !== null
const OCTAVE = 12
/** Stammtöne. H und B sind derselbe Ton, die Klaviatur schreibt B. */
const TONES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, h: 11 }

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
  if (!pressed || e.defaultPrevented || e.altKey || !controller.roll || (e.target instanceof Element && e.target.closest("[data-own-keys]"))) return
  if (isTaken(e.target)) {
    if (!e.ctrlKey && !e.metaKey && typesOn(e) && steps(e, controller)) e.preventDefault()
    return
  }
  if (e.ctrlKey || e.metaKey ? withCtrl(e, controller) : steps(e, controller) || plain(e, controller)) e.preventDefault()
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

/** Tasten der Schritt-Eingabe. Ein Buchstabe setzt den Ton, der dem letzten am nächsten liegt, mit Umschalt einen Halbton höher. */
function steps(e: KeyboardEvent, c: PianoController): boolean {
  if (!useStep.getState().on) return false
  const tone = TONES[e.key.toLowerCase()]
  if (tone !== undefined) {
    if (!e.repeat) c.sound(typeTone(tone + (e.shiftKey ? 1 : 0)), useStep.getState().velocity)
  } else if (e.key === "0") enterRest()
  else if (e.key.toLowerCase() === "t") enterTie()
  else if (e.key === "Backspace") enterBack()
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") moveStep(e.key === "ArrowRight" ? 1 : -1)
  else if (e.key === "Escape") openWindow(null)
  else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) enterChord()
  else return false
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
