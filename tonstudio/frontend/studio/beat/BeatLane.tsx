import { ChevronDown, ChevronUp } from "lucide-react"
import { useMemo, useRef, useState, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import type { Pattern } from "../../types"
import { CLICK_PAUSE_MS, grab } from "../history"
import { LaneStroke } from "./beatActions"
import { CELL_MIN_PX, focus, LANE_PX, LINES, NAME_PX } from "./beatLook"
import type { Mark } from "./beatModel"
import { fromHeight, LANE_KINDS, laneValues, shownValue, toHeight } from "./laneModel"
import { openLane, pickKind, useBeatLane } from "./laneStore"

interface Props {
  patternId: string
  pattern: Pattern
  pitch: number
  /** Name der Zeile */
  name: string
  color: string
  heads: readonly Mark[]
  open: boolean
}

/** Freier Rand über und unter den Säulen, damit sich die äußersten Werte leicht treffen lassen */
const EDGE_PX = 5
/** Jeder Druck auf eine andere Säule ist ein eigener Schritt. */
const ALWAYS = -1

/** Werte der gewählten Zeile, eine Säule je Schritt. Klebt am unteren Rand und rollt waagerecht mit dem Raster. */
export function BeatLane({ patternId, pattern, pitch, name, color, heads, open }: Props) {
  const { t } = useTranslation("tonstudio")
  const kind = useBeatLane((s) => s.kind)
  const { steps } = pattern.grid
  const values = useMemo(() => laneValues(pattern, pitch, kind), [pattern, pitch, kind])
  const [over, setOver] = useState<number | null>(null)
  const bars = useRef<HTMLDivElement>(null)
  const stroke = useRef<LaneStroke | null>(null)
  /** Letzter Druck: Ein Doppelklick bleibt derselbe Strich und damit ein Schritt. */
  const last = useRef<{ stroke: LaneStroke; step: number; at: number } | null>(null)

  function spot(e: { clientX: number; clientY: number }) {
    const r = bars.current!.getBoundingClientRect()
    const step = Math.min(steps - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * steps)))
    return { step, value: fromHeight(pattern, kind, 1 - (e.clientY - r.top - EDGE_PX) / (r.height - 2 * EDGE_PX)) }
  }
  function press(e: PointerEvent) {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { step, value } = spot(e)
    const { current: old } = last
    const again = old?.step === step && old.stroke.fits(patternId, pitch, kind) && performance.now() - old.at < CLICK_PAUSE_MS
    grab(again ? CLICK_PAUSE_MS : ALWAYS)
    stroke.current = again ? old.stroke : new LaneStroke(patternId, pattern, pitch, kind)
    last.current = { stroke: stroke.current, step, at: performance.now() }
    stroke.current.press(step, value)
  }
  const shown = over === null ? null : values[over]
  const Icon = open ? ChevronDown : ChevronUp
  const toggle = open ? t("beat_lane_close") : t("beat_lane_open")
  return (
    <div
      data-beat-lane={pitch} className="sticky bottom-0 z-[4] flex border-t border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-box,23_32_48))]"
      style={{ minWidth: NAME_PX + steps * CELL_MIN_PX, height: open ? LANE_PX : undefined }}
    >
      <div className="sticky left-0 z-[1] flex shrink-0 flex-col gap-0.5 bg-[rgb(var(--hh-s-box,23_32_48))] px-1 py-0.5" style={{ width: NAME_PX }}>
        <button type="button" aria-expanded={open} title={toggle} aria-label={`${toggle}: ${name}`} onClick={() => openLane(!open)} className={`flex w-full items-center gap-1 rounded-[4px] px-1 text-left text-xs leading-5 hover:bg-white/10 ${focus}`}>
          <Icon size={12} aria-hidden className="shrink-0 text-[#9aa7bc]" />
          <span className="min-w-0 flex-1 truncate font-bold text-[#c8f2ff]">{name}</span>
          {open && over !== null && shown !== null && <span className="shrink-0 text-[10px] tabular-nums text-[#9aa7bc]">{over + 1}: {shownValue(kind, shown)}</span>}
        </button>
        {open && (
          <div role="group" aria-label={t("beat_lane_kind")} className="grid grid-cols-[auto_auto] gap-0.5">
            {LANE_KINDS.map((k) => (
              <button
                key={k} type="button" aria-pressed={k === kind} title={t(`beat_lane_hint_${k}`)} onClick={() => pickKind(k)}
                className={`truncate rounded-[4px] px-1 text-[10px] font-bold leading-5 ${focus} ${k === kind ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:text-[#e8eef8]"}`}
              >{t(`beat_lane_${k}`)}</button>
            ))}
          </div>
        )}
      </div>
      {open && (
        <div
          ref={bars} role="group" data-lane-bars={kind} aria-label={t("beat_lane", { name, kind: t(`beat_lane_${kind}`) })} title={t("beat_lane_draw")}
          className="flex min-w-0 flex-1 cursor-crosshair touch-none bg-[rgb(var(--hh-s-tief,13_20_32))]"
          onPointerDown={press} onPointerLeave={() => setOver(null)} onPointerUp={() => { stroke.current = null }} onPointerCancel={() => { stroke.current = null }}
          onPointerMove={(e) => { const { step, value } = spot(e); setOver(step); stroke.current?.to(step, value) }}
          onDoubleClick={(e) => last.current?.stroke.reset(spot(e).step)}
        >
          {values.map((value, i) => (
            <div key={i} className={`relative min-w-0 flex-1 border-l ${LINES[heads[i]?.kind ?? ""]} ${heads[i]?.even ? "bg-white/[0.07]" : ""}`}>
              {kind === "shift" && <span aria-hidden className="absolute inset-x-0 top-1/2 border-t border-white/20" />}
              {value !== null && <Bar height={toHeight(pattern, kind, value)} middle={kind === "shift"} color={color} label={t("beat_lane_value", { step: i + 1, value: shownValue(kind, value) })} step={i} value={value} />}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Säule vom Boden, bei `middle` von der Mitte aus. Der helle Strich zeigt den Wert, auch wenn die Säule keine Höhe hat. */
function Bar({ height, middle, color, label, step, value }: { height: number; middle: boolean; color: string; label: string; step: number; value: number }) {
  const from = middle ? Math.min(0.5, height) : 0
  const long = middle ? Math.abs(height - 0.5) : height
  const at = (part: number) => `${part * 100}%`
  return (
    <div role="img" aria-label={label} data-bar={step} data-value={value} className="absolute inset-x-px" style={{ top: EDGE_PX, bottom: EDGE_PX }}>
      <div className="absolute inset-x-0 opacity-60" style={{ bottom: at(from), height: at(long), backgroundColor: color }} />
      <div className="absolute inset-x-0 h-[3px] translate-y-1/2 rounded-full bg-[#e8eef8]" style={{ bottom: at(height) }} />
    </div>
  )
}
