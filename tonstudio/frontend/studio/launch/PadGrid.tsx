import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { useKeyLabels } from "../pads/useKeyLabels"
import { useKeys } from "../record/keysModel"
import { DARK, GREEN, RED, keyOfPad, PADS, rowOf, SIDE } from "./deviceModel"
import { lightUp } from "./lightShow"
import { freeFocus, usePadKeys, type PadHands } from "./usePadKeys"

export interface PadLook {
  /** `null`: aus */
  color: string | null
  /** Für Vorleser und als Tooltip */
  name: string
  /** Steht klein auf dem Pad */
  text?: string
  glow?: "waits" | "plays"
  /** Leuchtet rot statt grün: Hier wird aufgenommen. */
  records?: boolean
  /** Schwächer beleuchtet */
  dim?: boolean
  off?: boolean
  /** Schalter: an oder aus, `undefined`: kein Schalter */
  pressed?: boolean
}

const light = (color: string): string => `radial-gradient(circle at 50% 42%, color-mix(in srgb, ${color} 62%, white), ${color} 72%)`
/** Farbe, in der das Pad gerade leuchtet */
export const shownColor = ({ color, glow, records }: PadLook): string | null => (glow === "plays" ? (records ? RED : GREEN) : color)
function paint(look: PadLook): CSSProperties {
  const { dim } = look
  const shown = shownColor(look)
  if (!shown) return { background: DARK, color: "#e3e7ee" }
  if (dim) return { background: `color-mix(in srgb, ${shown} 32%, ${DARK})`, color: "#eef2f8" }
  return { background: light(shown), boxShadow: `0 0 9px color-mix(in srgb, ${shown} 45%, transparent)`, color: "#0b0c0e" }
}

interface Props extends PadHands {
  label: string
  looks: readonly PadLook[]
  /** Die Pads sind Töne: Sie klingen, solange man sie hält, und je weiter oben man trifft, desto lauter. */
  notes?: boolean
  /** Rechtsklick oder Menü-Taste */
  onEdit?: (pad: number) => void
  /** Anschlag nach der Stelle im Pad, 0 unten bis 1 oben */
  onTouch?: (share: number) => void
}

/** 64 leuchtende Pads. Bedienbar mit Maus, mehreren Fingern, PC-Tasten sowie Pfeiltasten und Eingabe. */
export function PadGrid({ label, looks, notes = false, hit, lift, onEdit, onTouch }: Props) {
  const { i18n } = useTranslation("tonstudio")
  const german = i18n.language.startsWith("de")
  const keyLabel = useKeyLabels(german)
  const keys = useKeys((s) => !s.open)
  /** Nur ein Pad liegt in der Tab-Reihenfolge, weiter geht es mit den Pfeilen. */
  const [spot, setSpot] = useState(0)
  /** Gesperrte Pads nimmt der Browser nicht in die Reihenfolge. */
  const tab = looks[spot].off ? looks.findIndex((look) => !look.off) : spot
  usePadKeys(notes, { hit, lift })
  const grid = useRef<HTMLDivElement>(null)
  useEffect(() => lightUp([...grid.current!.querySelectorAll<HTMLElement>("[data-light]")]), [])

  function press(e: PointerEvent<HTMLButtonElement>, pad: number) {
    if (e.button !== 0) return
    freeFocus()
    if (notes) {
      const { top, height } = e.currentTarget.getBoundingClientRect()
      e.currentTarget.setPointerCapture(e.pointerId)
      onTouch?.(1 - (e.clientY - top) / height)
      return hit(pad, e.pointerId, e.timeStamp, e.shiftKey)
    }
    // Beim Finger gibt der Browser den Ton erst mit dem Loslassen frei.
    if (e.pointerType !== "touch") hit(pad, e.pointerId, e.timeStamp, false)
  }
  function arrows(e: KeyboardEvent<HTMLDivElement>) {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: SIDE, ArrowUp: -SIDE }[e.code]
    if (by === undefined) return
    e.preventDefault()
    e.stopPropagation()
    let next = tab + by
    const inside = () => next >= 0 && next < PADS.length && (Math.abs(by) !== 1 || rowOf(next) === rowOf(tab))
    while (inside() && looks[next].off) next += by
    if (!inside()) return
    setSpot(next)
    e.currentTarget.querySelector<HTMLElement>(`[data-launch="${next}"]`)?.focus()
  }
  return (
    <div ref={grid} role="group" aria-label={label} className="col-span-8 row-span-8 grid touch-none select-none grid-cols-8 grid-rows-[repeat(8,minmax(0,1fr))] gap-[inherit]" onKeyDown={arrows}>
      {PADS.map((pad) => {
        const look = looks[pad]
        const shift = !notes && rowOf(pad) >= 4
        const hasKey = keys && !look.off && (!notes || rowOf(pad) >= 4)
        return (
          <button
            key={pad} type="button" data-launch={pad} data-lit={look.color !== null || undefined} data-glow={look.glow} data-records={look.records} disabled={look.off} tabIndex={pad === tab ? 0 : -1}
            aria-label={look.name} aria-pressed={look.pressed} title={look.name} style={paint(look)} onFocus={() => setSpot(pad)}
            // Der Fokus bleibt, wo er war: Sonst drückte die Leertaste das Pad noch einmal, statt zu stoppen.
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => press(e, pad)} onPointerCancel={(e) => lift(e.pointerId)}
            onPointerUp={(e) => { if (notes) lift(e.pointerId, e.timeStamp); else if (e.pointerType === "touch") hit(pad, e.pointerId, e.timeStamp, false) }}
            onClick={(e) => { if (e.detail === 0) { hit(pad, "tap", e.timeStamp, false); if (notes) setTimeout(() => lift("tap"), 180) } }}
            onContextMenu={(e) => { e.preventDefault(); onEdit?.(pad) }}
            className={`relative flex min-h-0 min-w-0 flex-col justify-between overflow-hidden rounded-[12%] p-[6%] text-left leading-none outline-none transition-[filter] active:brightness-125 focus-visible:ring-2 focus-visible:ring-white ${look.glow === "plays" ? "hh-pad-plays" : ""}`}
          >
            {look.glow === "waits" && <span aria-hidden className="hh-pad-waits absolute inset-0" style={{ background: light(look.records ? RED : GREEN) }} />}
            {/* Lichteffekte: Farbe und Deckkraft setzt lightShow.ts. Pads mit heller Schrift leuchten schwächer, blinkende gar nicht. */}
            <span aria-hidden data-light={look.glow === "waits" ? "none" : look.dim || shownColor(look) === null ? "weak" : "full"} className="pointer-events-none absolute inset-0 opacity-0" />
            <span className="relative flex w-full items-start justify-between gap-0.5">
              <span lang={i18n.language} className="line-clamp-2 min-w-0 hyphens-auto break-words text-[clamp(8px,1.5cqmin,12px)] font-bold leading-[1.15]">{look.text}</span>
              {look.glow && <span aria-hidden className="text-[clamp(8px,1.4cqmin,11px)]">{look.glow === "waits" ? "…" : look.records ? "●" : "▶"}</span>}
            </span>
            {hasKey && <kbd aria-hidden className="relative self-end font-sans text-[clamp(8px,1.6cqmin,12px)] font-semibold opacity-80">{shift ? "⇧" : ""}{keyOfPad(pad) === "Comma" ? "," : keyLabel(keyOfPad(pad))}</kbd>}
          </button>
        )
      })}
    </div>
  )
}
