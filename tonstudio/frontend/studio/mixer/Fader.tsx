import { useEffect, useRef } from "react"
import { CLICK_PAUSE_MS, grab } from "../history"
import { GAIN_MAX, GAIN_MIN } from "../trackEdits"
import { faderDb, faderShare, MARKS, STEP_DB, stepDb } from "./faderModel"

/** Zweimal so schnell gedrückt: zurück auf 0 dB. Gilt auch für Finger. */
const DOUBLE_MS = 350
/** Höhe des Griffs in Pixeln */
const CAP = 22

interface Props {
  label: string
  value: number
  spoken: string
  hint: string
  /** Vorgeschlagene Stellung in dB, gestrichelt */
  ghost?: number
  onChange: (db: number) => void
}

/** Senkrechter Fader. Er springt nicht zum Zeiger, sondern geht mit ihm mit: Ein Klick daneben macht nichts plötzlich laut. */
export function Fader({ label, value, spoken, hint, ghost, onChange }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; share: number } | null>(null)
  const pressed = useRef(-Infinity)
  const now = useRef({ value, onChange })
  useEffect(() => { now.current = { value, onChange } })
  useEffect(() => {
    const el = root.current!
    let rest = 0
    // Von Hand angemeldet: Nur so lässt sich das Scrollen der Seite verhindern.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.deltaY === 0) return
      e.preventDefault()
      // Touchpads liefern viele kleine Stücke, ein Rad je Raste rund 100.
      rest += e.deltaMode === 0 ? e.deltaY / 100 : Math.sign(e.deltaY)
      const steps = Math.trunc(rest * 2)
      if (steps === 0) return
      rest -= steps / 2
      grab()
      now.current.onChange(Math.min(GAIN_MAX, Math.max(GAIN_MIN, now.current.value - steps * STEP_DB)))
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  }, [])
  const at = (db: number) => `calc(${CAP / 2}px + (100% - ${CAP}px) * ${faderShare(db).toFixed(4)})`
  return (
    <div
      ref={root} role="slider" tabIndex={0} data-fader aria-orientation="vertical" aria-label={label} aria-valuemin={GAIN_MIN} aria-valuemax={GAIN_MAX} aria-valuenow={value} aria-valuetext={spoken}
      title={`${label}: ${spoken}. ${hint}`}
      className="relative w-9 cursor-grab touch-none select-none rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff] active:cursor-grabbing"
      onKeyDown={(e) => {
        const next = e.ctrlKey || e.metaKey || e.altKey ? null : stepDb(e.code, value)
        if (next === null) return
        e.preventDefault()
        e.stopPropagation()
        grab()
        onChange(next)
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        grab(CLICK_PAUSE_MS)
        e.currentTarget.setPointerCapture(e.pointerId)
        const twice = e.timeStamp - pressed.current < DOUBLE_MS
        pressed.current = twice ? -Infinity : e.timeStamp
        if (twice) onChange(0)
        drag.current = { y: e.clientY, share: faderShare(twice ? 0 : value) }
      }}
      onPointerMove={(e) => {
        if (!drag.current || e.clientY === drag.current.y) return
        pressed.current = -Infinity
        // Mit Umschalt fünfmal so fein
        const way = (drag.current.y - e.clientY) / Math.max(1, e.currentTarget.clientHeight - CAP) / (e.shiftKey ? 5 : 1)
        const share = Math.min(1, Math.max(0, drag.current.share + way))
        drag.current = { y: e.clientY, share }
        onChange(faderDb(share))
      }}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
    >
      <span aria-hidden className="absolute inset-y-[11px] left-1/2 w-1 -translate-x-1/2 rounded-full bg-[rgb(var(--hh-s-tief,13_20_32))]" />
      {ghost !== undefined && <span aria-hidden data-fader-ghost={ghost} className="absolute left-0 w-full border-t-2 border-dashed border-[#69d7ff]" style={{ bottom: at(ghost) }} />}
      {MARKS.map((db) => <span key={db} aria-hidden className={`absolute left-0 h-px ${db === 0 ? "w-full bg-[#9aa7bc]" : "w-2 bg-[#9aa7bc]/50"}`} style={{ bottom: at(db) }} />)}
      <span aria-hidden className="absolute left-1/2 w-7 -translate-x-1/2 translate-y-1/2 rounded-[4px] border border-white/40 bg-[linear-gradient(#cfd8e6,#8593aa_46%,#ffffff_47%,#ffffff_53%,#8593aa_54%,#5d6b82)] shadow" style={{ height: CAP, bottom: at(value) }} />
    </div>
  )
}
