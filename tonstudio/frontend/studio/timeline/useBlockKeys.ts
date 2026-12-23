import { useEffect } from "react"
import { select, selectAll, selected } from "../selection"
import type { TimelineController } from "./controller"

/** Eingaben, Regler und Auswahllisten haben eigene Tasten, ein Dialog oder Menü verdeckt die Zeitachse. */
function keysAreTaken(target: EventTarget | null): boolean {
  if (document.querySelector("[aria-modal='true'], [role=menu]")) return true
  return target instanceof Element && target.closest("input, textarea, select, [contenteditable=true]") !== null
}

/** Tasten für Blöcke. Sie gelten im ganzen Studio, die Zeitachse braucht dafür keinen Fokus. */
export function useBlockKeys(controller: TimelineController): void {
  useEffect(() => {
    const { blocks } = controller
    const onKey = (e: KeyboardEvent) => {
      const pressed = e.type === "keydown"
      if (blocks.active) {
        if (pressed && e.key === "Escape") blocks.cancel()
        else blocks.hold({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })
        e.preventDefault()          // Alt öffnet sonst das Browsermenü
        e.stopPropagation()         // Strg+Z oder Leertaste nicht mitten im Zug
        return
      }
      if (!pressed || e.defaultPrevented || e.altKey || keysAreTaken(e.target)) return
      const letter = e.key.toLowerCase()
      if (e.ctrlKey || e.metaKey) {
        if (letter !== "a" || e.shiftKey) return
        selectAll()
      } else if (e.key === "Escape" && selected().size > 0) select([])
      else return
      e.preventDefault()
    }
    // Vor allen anderen: Beim Ziehen gehört jede Taste dem Ziehen
    document.addEventListener("keydown", onKey, { capture: true })
    document.addEventListener("keyup", onKey, { capture: true })
    return () => {
      document.removeEventListener("keydown", onKey, { capture: true })
      document.removeEventListener("keyup", onKey, { capture: true })
    }
  }, [controller])
}
