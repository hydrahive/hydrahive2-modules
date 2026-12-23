// Tasten am Griff einer Spur oder eines Abschnitts. Pfeile wandern durch die Liste, mit Umschalt nehmen sie den Eintrag mit.
import type { KeyboardEvent } from "react"
import { focusItem, type Axis } from "./reorder"

/** `back` und `on`: einen Platz nach vorn oder hinten verschieben */
export type GripAction = "back" | "on" | "rename" | "double" | "ghost" | "delete" | "group" | "ungroup"

const ARROWS = { y: ["ArrowUp", "ArrowDown"], x: ["ArrowLeft", "ArrowRight"] }

/** Welcher Befehl gemeint ist. Das Wandern des Fokus erledigt die Funktion selbst. */
export function gripAction(e: KeyboardEvent<HTMLElement>, axis: Axis, index: number): GripAction | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined
  const { key, shiftKey, repeat } = e
  const step = ARROWS[axis].indexOf(key)
  const target = !shiftKey && step >= 0 ? index + (step === 0 ? -1 : 1) : key === "Home" ? 0 : key === "End" ? Infinity : undefined
  if (target !== undefined) {
    e.preventDefault()
    focusItem(e.currentTarget.closest<HTMLElement>("ul, ol"), target)
    return undefined
  }
  const action = step === 0 ? "back" : step === 1 ? "on" : key === "F2" ? "rename"
    : key === "Delete" || key === "Backspace" ? "delete" : key.toLowerCase() === "d" ? (shiftKey ? "ghost" : "double")
    : axis === "y" && key.toLowerCase() === "g" ? (shiftKey ? "ungroup" : "group") : undefined
  if (!action) return undefined
  e.preventDefault()
  // Gehalten verschiebt nur der Pfeil weiter, alles andere geschähe sonst mehrfach
  return repeat && step < 0 ? undefined : action
}
