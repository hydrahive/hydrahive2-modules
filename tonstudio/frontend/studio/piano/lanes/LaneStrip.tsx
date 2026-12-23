import { ChevronDown, ChevronUp } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { isSwitch } from "../../../edit/lanes"
import { Slider } from "../../Slider"
import { useStudio } from "../../store"
import { readPalette } from "../../timeline/palette"
import { KEYS_WIDTH, RULER } from "../drawRoll"
import type { PianoController } from "../pianoController"
import type { Roll } from "../roll"
import { clearLane } from "./laneActions"
import { LANE_HEAD, laneChoice, laneFits, laneHeight, laneOf, NAMED_LANES } from "./laneModel"
import { BEND_START, isLaneShown, LANE_SHAPES, pickLane, pickShape, setBend, setHold, toggleLane, useLane } from "./laneStore"
import { LaneTool } from "./laneTool"

const NO_PATTERNS = {}
const button = "shrink-0 rounded-[4px] px-1.5 text-[11px] font-bold leading-[18px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] disabled:opacity-40"
const tone = (on: boolean) => (on ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:text-[#e8eef8]")

/** Leiste für Anschlag, Regler, Pedal und Tonhöhenrad zwischen den Noten und ihrer Rollleiste. `bar`: deren Breite */
export function LaneStrip({ controller, roll, bar }: { controller: PianoController; roll: Roll; bar: number }) {
  const { t } = useTranslation("tonstudio")
  const state = useLane()
  const { id, shape, bend, hold } = state
  const shown = isLaneShown(state)
  const [tool] = useState(() => new LaneTool(controller, () => useStudio.getState().song?.patterns ?? NO_PATTERNS))
  const [height, setHeight] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const cursor = useRef<HTMLDivElement>(null)

  // Die Höhe richtet sich nach dem ganzen Editor: Den Noten bleibt ihr Mindestplatz.
  useLayoutEffect(() => {
    const parent = root.current!.parentElement!
    const measure = () => {
      const space = parent.clientHeight - bar - RULER
      if (space <= 0) return
      useLane.setState({ fits: laneFits(space) })
      setHeight(laneHeight(space))
    }
    measure()
    const size = new ResizeObserver(measure)
    size.observe(parent)
    return () => size.disconnect()
  }, [bar])

  useEffect(() => {
    controller.lane = tool
    return () => { controller.lane = null }
  }, [controller, tool])
  useEffect(() => {
    if (!shown) return
    const el = box.current!
    const show = () => tool.attach(canvas.current, cursor.current, readPalette(el))
    show()
    const theme = new MutationObserver(show)
    theme.observe(document.documentElement, { attributes: true })
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? controller.height : 1
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.005)
        controller.zoom(factor, Math.max(0, e.clientX - el.getBoundingClientRect().left - KEYS_WIDTH))
      } else if (e.shiftKey) controller.panBy((e.deltaX || e.deltaY) * unit, 0)
      else controller.panBy(e.deltaX * unit, e.deltaY * unit)
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => {
      theme.disconnect()
      el.removeEventListener("wheel", wheel)
      tool.cancel()
      tool.attach(null, null, null)
    }
  }, [controller, tool, shown])
  useEffect(() => tool.resize(height), [tool, height])
  useEffect(() => tool.check(roll), [tool, roll])
  useEffect(() => { tool.cancel(); controller.invalidate() }, [tool, controller, id, shape])

  const at = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    return [e.clientX - r.left - KEYS_WIDTH, e.clientY - r.top] as const
  }
  const lane = laneOf(id)
  const pedal = lane !== null && isSwitch(lane)
  const nameOf = (id: string) => ((NAMED_LANES as readonly string[]).includes(id) ? t(`lane_name_${id}`) : t("lane_name_other", { number: id.slice(2) }))
  const hint = lane === null ? t("lane_hint_velocity") : pedal ? t("lane_hint_pedal") : t("lane_hint_value")
  // Anschläge lassen sich nicht löschen, ein Pedal kennt keine Linie.
  const usable = (s: string) => (s === "erase" ? lane !== null : s === "free" || !pedal)
  const drawn = usable(shape) ? shape : "free"
  const patternId = roll.part.pattern_id
  const toggle = shown ? t("lane_hide") : t("lane_show")
  const Icon = shown ? ChevronDown : ChevronUp
  return (
    <div ref={root} data-lane={shown ? id : ""} className="col-span-2 min-w-0">
      <div className="flex items-center gap-x-1.5 overflow-hidden bg-[rgb(var(--hh-s-kopf,31_42_61))] px-1.5" style={{ height: LANE_HEAD }}>
        <button type="button" aria-expanded={shown} aria-label={toggle} title={toggle} onClick={toggleLane} className={`${button} flex items-center gap-1 ${tone(false)}`}>
          <Icon size={13} aria-hidden />{t("lane")}
        </button>
        {shown && (
          <>
            <select
              aria-label={t("lane_pick")} title={hint} value={id} onChange={(e) => pickLane(e.target.value)}
              className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1 text-[11px] leading-4 text-[#e8eef8]"
            >
              {laneChoice(roll.pattern, id).map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
            </select>
            <div role="group" aria-label={t("lane_shape")} className="flex gap-0.5">
              {LANE_SHAPES.map((s) => (
                <button
                  key={s} type="button" aria-pressed={drawn === s} disabled={!usable(s)} title={t(`lane_shape_hint_${s}`)}
                  onClick={() => pickShape(s)} className={`${button} ${tone(drawn === s)}`}
                >{t(`lane_shape_${s}`)}</button>
              ))}
            </div>
            {drawn === "curve" && (
              <Slider
                label={t("lane_bend")} value={bend} min={-100} max={100} step={5} reset={BEND_START} spoken={`${bend} %`} shown={`${bend} %`}
                hint={t("lane_bend_hint")} className="w-24" onChange={setBend}
              />
            )}
            {lane !== null && !pedal && (
              <button type="button" aria-pressed={hold} title={t("lane_hold_hint")} onClick={() => setHold(!hold)} className={`${button} ${tone(hold)}`}>{t("lane_hold")}</button>
            )}
            {lane !== null && (
              <button type="button" title={t("lane_clear_hint")} onClick={() => clearLane(patternId, id)} className={`${button} ${tone(false)}`}>{t("lane_clear")}</button>
            )}
          </>
        )}
      </div>
      {shown && (
        <div
          ref={box} role="img" tabIndex={-1} aria-label={`${t("lane")}: ${nameOf(id)}`} title={hint}
          className="relative cursor-crosshair touch-none select-none overflow-hidden outline-none" style={{ height, marginRight: bar }}
          onPointerDown={(e) => {
            const [x, y] = at(e)
            if (e.button !== 0 || x < 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            tool.down(x, y, e.altKey)
          }}
          onPointerMove={(e) => tool.move(...at(e))} onPointerUp={() => tool.up()} onPointerCancel={() => tool.cancel()} onPointerLeave={() => tool.leave()}
        >
          <canvas ref={canvas} aria-hidden className="absolute left-0 top-0 block" />
          <div ref={cursor} aria-hidden className="pointer-events-none absolute left-0 top-0 h-full" style={{ visibility: "hidden" }}>
            <div className="absolute -left-px h-full w-0.5 bg-white/80" />
          </div>
        </div>
      )}
    </div>
  )
}
