// PC-Tastatur als Klaviatur. Solange sie offen ist, gehören die Buchstaben ihr, auch wenn der Fokus woanders liegt: Nach
// einem Klick auf „Aufnehmen“ soll man sofort spielen können.
import { useEffect, useRef } from "react"
import { VELOCITY } from "../piano/roll"
import { heardAt } from "../player"
import { KEY_CODES, OCTAVE_DOWN, OCTAVE_UP } from "./keysModel"
import { playIn } from "./playIn"

const ACCENT = 127

/** Eingabefelder, Menüs und Dialoge haben eigene Tasten. Regler und Häkchen brauchen keine Buchstaben. */
export function isTaken(target: EventTarget | null): boolean {
  if (document.querySelector("[aria-modal='true'], [role=menu]")) return true
  return target instanceof Element && target.closest("input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable=true]") !== null
}

/** `base`: Ton der ersten Taste. `active`: Gerade hat niemand anderes die Buchstaben (Pads, Schritt-Eingabe). */
export function usePcKeys(trackId: string, base: number, active: boolean, onOctave: (by: 1 | -1) => void): void {
  // Neu gezeichnet wird schon, wenn eine Taste aufleuchtet. Die Tasten neu anzumelden ließe dabei alle los.
  const now = useRef({ base, onOctave })
  useEffect(() => { now.current = { base, onOctave } })
  useEffect(() => {
    if (!active) return
    /** Gedrückte Tasten mit ihrem Ton: Nach einem Oktavwechsel endet trotzdem der richtige. */
    const down = new Map<string, number>()
    const onDown = (e: KeyboardEvent) => {
      const { code } = e
      const nr = (KEY_CODES as readonly string[]).indexOf(code)
      const octave = code === OCTAVE_DOWN ? -1 : code === OCTAVE_UP ? 1 : null
      if ((nr < 0 && octave === null) || e.ctrlKey || e.metaKey || e.altKey || isTaken(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat || down.has(code)) return
      if (octave !== null) return now.current.onOctave(octave)
      const pitch = now.current.base + nr
      if (pitch > 127) return
      down.set(code, pitch)
      playIn(trackId, { type: "on", pitch, velocity: e.shiftKey ? ACCENT : VELOCITY, time: heardAt(e.timeStamp) })
    }
    const release = (code: string, stamp?: number) => {
      const pitch = down.get(code)
      if (pitch === undefined) return
      down.delete(code)
      playIn(trackId, { type: "off", pitch, time: heardAt(stamp) })
    }
    const onUp = (e: KeyboardEvent) => release(e.code, e.timeStamp)
    // Verliert die Seite den Fokus, kommt das Loslassen nie an.
    const all = () => { for (const code of [...down.keys()]) release(code) }
    // Am Fenster statt am Dokument: So kommen die Tasten der Zeitachse nicht zuvor.
    window.addEventListener("keydown", onDown, { capture: true })
    window.addEventListener("keyup", onUp, { capture: true })
    window.addEventListener("blur", all)
    return () => {
      all()
      window.removeEventListener("keydown", onDown, { capture: true })
      window.removeEventListener("keyup", onUp, { capture: true })
      window.removeEventListener("blur", all)
    }
  }, [trackId, active])
}
