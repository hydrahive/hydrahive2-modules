// PC-Tasten für die Pads. Sie gelten, solange das Launchpad offen ist, egal wo der Fokus liegt.
import { useEffect, useRef } from "react"
import { useKeys } from "../record/keysModel"
import { isTaken } from "../record/usePcKeys"
import { padOfKey } from "./deviceModel"

export interface PadHands {
  /** `from`: Finger oder Taste, dieselbe Angabe kommt beim Loslassen wieder. */
  hit: (pad: number, from: string | number, stamp: number, loud: boolean) => void
  lift: (from: string | number, stamp?: number) => void
}

/**
 * Wer spielt, bedient gerade nichts anderes: Sonst drückte die Leertaste den zuletzt geklickten Knopf, statt zu stoppen, und
 * eine Auswahlliste behielte die Buchstaben. Ein Pad, das mit den Pfeiltasten gewählt ist, behält den Fokus.
 */
export function freeFocus(): void {
  const now = document.activeElement
  if (now instanceof HTMLElement && !now.matches("[data-launch]")) now.blur()
}

/** `notes`: Die Pads sind Töne, Umschalt schlägt dann laut an. Ist die Klaviatur offen, gehören die Buchstaben ihr. */
export function usePadKeys(notes: boolean, hands: PadHands): void {
  const now = useRef(hands)
  useEffect(() => { now.current = hands })
  const free = useKeys((s) => !s.open)
  useEffect(() => {
    if (!free) return
    const down = new Set<string>()
    const onDown = (e: KeyboardEvent) => {
      const { code } = e
      const pad = padOfKey(code, notes, e.shiftKey)
      if (pad === null || e.ctrlKey || e.metaKey || e.altKey || isTaken(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat || down.has(code)) return
      down.add(code)
      freeFocus()
      now.current.hit(pad, code, e.timeStamp, e.shiftKey)
    }
    const onUp = (e: KeyboardEvent) => { if (down.delete(e.code)) now.current.lift(e.code, e.timeStamp) }
    // Verliert die Seite den Fokus, kommt das Loslassen nie an.
    const all = () => { for (const code of down) now.current.lift(code); down.clear() }
    // Am Fenster: So kommen die Kürzel für Blöcke, Aufnahme und Tempo nicht zuvor.
    window.addEventListener("keydown", onDown, { capture: true })
    window.addEventListener("keyup", onUp, { capture: true })
    window.addEventListener("blur", all)
    return () => {
      all()
      window.removeEventListener("keydown", onDown, { capture: true })
      window.removeEventListener("keyup", onUp, { capture: true })
      window.removeEventListener("blur", all)
    }
  }, [notes, free])
}
