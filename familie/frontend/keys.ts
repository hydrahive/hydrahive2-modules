import type { KeyboardEvent } from "react"

/** Tastatur für Flächen mit role="button": Enter und Leertaste lösen aus, nur wenn die Fläche selbst den Fokus hat. */
export function pressKey(action: () => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); action() }
  }
}
