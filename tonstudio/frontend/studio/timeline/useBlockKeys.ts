import { useEffect } from "react"
import type { BlockAction } from "../blockActions"
import { runChosen } from "../chosenActions"
import { selectVisible } from "../folds"
import { openEditor } from "../openEditor"
import { select, selected } from "../selection"
import type { TimelineController } from "./controller"

const LETTERS: Record<string, BlockAction | undefined> = { s: "split", g: "glue", d: "double", l: "release", m: "mute" }
/** Mit Strg oder Cmd */
const CLIPBOARD: Record<string, BlockAction | undefined> = { x: "cut", c: "copy", v: "paste" }

function actionFor(e: KeyboardEvent): BlockAction | undefined {
  if (e.key === "Delete" || e.key === "Backspace") return "delete"
  const action = LETTERS[e.key.toLowerCase()]
  if (!e.shiftKey) return action
  return action === "double" ? "ghost" : undefined
}

const inside = (target: EventTarget | null, selector: string) => target instanceof Element && target.closest(selector) !== null

/** Am Griff einer Spur oder eines Abschnitts gelten diese Tasten ihm, nicht den ausgewählten Blöcken. */
const GRIP_KEYS = new Set(["delete", "backspace", "d"])

/** Dort gelten dieselben Tasten den Noten oder Punkten. */
const EDITORS = "[data-piano], [data-piano-tools], [data-beat], [data-event-list], [data-score], [data-automation], [data-editor-head]"
const UNDO = "[data-undo]"
const SWALLOWS_DELETE = `${EDITORS}, [data-mixer], [data-mixes]`

/**
 * Wird der gedrückte Knopf gesperrt oder verschwindet er, fällt der Fokus auf die Seite. Gemeint ist weiter der Editor, in dem
 * er stand: Das nächste Entf darf keinen Block in der Zeitachse löschen. Gilt bis zum nächsten Klick oder Fokus. Die Knopfgruppe für
 * Rückgängig zählt dabei nicht: Wer im Editor etwas zurücknimmt, ist mit den Gedanken noch dort.
 */
class FocusTrace {
  private home: Element | null = null
  /** Safari gibt einem angeklickten Knopf keinen Fokus, darum zählt das Ziel des Klicks. */
  readonly note = (e: Event) => { if (!inside(e.target, UNDO)) this.home = document.activeElement?.closest(SWALLOWS_DELETE) ?? null }
  readonly clear = (e: Event) => { if (!inside(e.target, UNDO)) this.home = null }
  lost = (target: EventTarget | null): boolean => (target === document.body || inside(target, UNDO)) && this.home?.isConnected === true
}

/** Eingaben haben eigene Tasten, ein Dialog oder Menü verdeckt die Zeitachse. Ein Regler setzt sich mit Entf zurück, und wer im Mischpult ist, meint keine Blöcke. */
function isTaken(e: KeyboardEvent): boolean {
  if (document.querySelector("[aria-modal='true'], [role=menu]")) return true
  if (inside(e.target, EDITORS)) return true
  return inside(e.target, "input:not([type=range]), textarea, select, [contenteditable=true]")
    || ((e.key === "Delete" || e.key === "Backspace") && inside(e.target, "input, [data-mixer], [data-mixes]"))
    || (GRIP_KEYS.has(e.key.toLowerCase()) && inside(e.target, "[data-grip]"))
    || (e.key.toLowerCase() === "g" && inside(e.target, "ul [data-grip]"))          // gruppiert Spuren
}

/** Tasten für Blöcke und Audio-Clips. Sie gelten im ganzen Studio, die Zeitachse braucht dafür keinen Fokus. */
export function useBlockKeys(controller: TimelineController): void {
  useEffect(() => {
    const { blocks, sections, strips } = controller
    const trace = new FocusTrace()
    const onKey = (e: KeyboardEvent) => {
      const pressed = e.type === "keydown"
      if (blocks.active) {
        if (pressed && e.key === "Escape") blocks.cancel()
        else blocks.hold({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })
        e.preventDefault()          // Alt öffnet sonst das Browsermenü
        e.stopPropagation()         // Strg+Z oder Leertaste nicht mitten im Zug
        return
      }
      if (sections.active || strips.active) {
        if (pressed && e.key === "Escape") {
          sections.cancel()
          strips.cancel()
        }
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (!pressed || e.defaultPrevented || e.altKey || isTaken(e) || trace.lost(e.target)) return
      if (e.ctrlKey || e.metaKey) {
        const letter = e.key.toLowerCase()
        const action = CLIPBOARD[letter]
        if (e.shiftKey || (letter !== "a" && !action)) return
        if (!action) selectVisible()
        // Ohne ausgewählte Blöcke oder mit markiertem Text gilt die normale Zwischenablage des Browsers.
        else if (action !== "paste" && (selected().size === 0 || !window.getSelection()?.isCollapsed)) return
        else if (!e.repeat) runChosen(action, controller.splitTick())
      } else {
        if (e.key.toLowerCase() === "b" && !e.shiftKey) {
          if (!e.repeat) controller.setPen(!controller.pen)
          return e.preventDefault()
        }
        if (e.key === "Escape" && controller.pen && selected().size === 0) {
          controller.setPen(false)
          return e.preventDefault()
        }
        if (selected().size === 0) return
        const action = actionFor(e)
        if (e.key === "Enter" && inside(e.target, "[data-timeline] [role=application]")) openEditor()
        else if (e.key === "Escape") select([])
        else if (!action) return
        else if (!e.repeat) runChosen(action, controller.splitTick())
      }
      e.preventDefault()
    }
    // Vor allen anderen: Beim Ziehen gehört jede Taste dem Ziehen
    document.addEventListener("keydown", onKey, { capture: true })
    document.addEventListener("keyup", onKey, { capture: true })
    document.addEventListener("focusin", trace.note)
    // Ein Klick auf den schon fokussierten Knopf meldet keinen neuen Fokus.
    document.addEventListener("click", trace.note, { capture: true })
    document.addEventListener("pointerdown", trace.clear, { capture: true })
    return () => {
      document.removeEventListener("focusin", trace.note)
      document.removeEventListener("click", trace.note, { capture: true })
      document.removeEventListener("pointerdown", trace.clear, { capture: true })
      document.removeEventListener("keydown", onKey, { capture: true })
      document.removeEventListener("keyup", onKey, { capture: true })
    }
  }, [controller])
}
