import { memo, useCallback, useEffect, useMemo, useRef, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { stepTicks } from "../../edit/beat"
import { VELOCITY, type Roll } from "../piano/roll"
import { useRoll } from "../piano/useRoll"
import { audition, position, usePlayer } from "../player"
import { BeatStroke, keepRow, rowsId, useBeatRows, type CellAt } from "./beatActions"
import { moreRows, readCells, rowCells, rowsOf, stepMarks, type Mark } from "./beatModel"
import { BeatTools } from "./BeatTools"
import { rowName } from "./drumNames"

const NAME_PX = 148
const HEAD_PX = 18
const ROW_PX = 27
/** Schmaler wird kein Feld, dann rollt das Raster waagerecht. */
const CELL_MIN_PX = 14
const NO_ROWS: readonly number[] = []
const focus = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"

/** Beatcomputer des ausgewählten Blocks. `tools`: Platz für die Kopfzeile neben den Reitern */
export function BeatEditor({ tools }: { tools: HTMLElement | null }) {
  const { t } = useTranslation("tonstudio")
  const found = useRoll()
  if (!found) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center p-4 text-center">
        <div>
          <p className="text-sm font-black text-[#e8eef8]">{t("piano_empty")}</p>
          <p className="mt-1 text-sm text-[#9aa7bc]">{t("beat_empty_text")}</p>
        </div>
      </div>
    )
  }
  return (
    <>
      {tools && createPortal(<BeatTools roll={found.roll} />, tools)}
      <BeatGrid roll={found.roll} />
    </>
  )
}

function BeatGrid({ roll }: { roll: Roll }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { pattern, part, track, bars, color } = roll
  const { steps } = pattern.grid
  const patternId = part.pattern_id
  const { drums } = track.instrument
  const extra = useBeatRows((s) => s.rows[rowsId(patternId)]) ?? NO_ROWS
  const rows = useMemo(() => rowsOf(roll, extra), [roll, extra])
  const cells = useMemo(() => rowCells(pattern), [pattern])
  // Text statt Objekte: Er bleibt gleich, solange sich Raster und Takte nicht ändern.
  const marks = JSON.stringify(stepMarks(pattern, bars))
  const heads = useMemo(() => JSON.parse(marks) as Mark[], [marks])
  const root = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const lamp = useRef<HTMLDivElement>(null)
  const stroke = useRef<BeatStroke | null>(null)
  /** Ein Finger malt erst, wenn klar ist, dass er nicht rollt. */
  const waiting = useRef<{ stroke: BeatStroke; at: CellAt } | null>(null)
  const trackId = track.id
  useLamp(lamp, roll)
  const sound = useCallback((pitch: number) => void audition(trackId, pitch, VELOCITY), [trackId])

  /** Feld unter dem Zeiger, außerhalb das nächste */
  function cellAt(e: { clientX: number; clientY: number }): CellAt {
    const r = body.current!.getBoundingClientRect()
    const inside = (value: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(value)))
    return {
      step: inside(((e.clientX - r.left - NAME_PX) / (r.width - NAME_PX)) * steps, steps),
      pitch: rows[inside((e.clientY - r.top) / ROW_PX, rows.length)],
    }
  }
  function begin(next: BeatStroke, at: CellAt) {
    stroke.current = next
    next.to(at, rows)
    // Bei laufender Wiedergabe hört man die Note ohnehin an ihrer Stelle.
    if (next.fills && usePlayer.getState().state !== "playing") sound(at.pitch)
  }
  function press(e: PointerEvent) {
    if (e.button !== 0 || !(e.target as Element).closest("[role=gridcell]")) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const at = cellAt(e)
    const filled = readCells(cells.get(at.pitch) ?? "", steps)[at.step].velocity > 0
    const next = new BeatStroke(patternId, !filled)
    if (e.pointerType === "touch") waiting.current = { stroke: next, at }
    else begin(next, at)
  }
  function flush() {
    if (waiting.current) begin(waiting.current.stroke, waiting.current.at)
    waiting.current = null
  }
  function end() {
    stroke.current = null
    waiting.current = null
  }

  const width = { minWidth: NAME_PX + steps * CELL_MIN_PX }
  return (
    // Ein Klick auf ein Feld gibt dem Raster den Fokus: Entf löscht dann nicht den Block auf der Zeitachse.
    <div ref={root} data-beat tabIndex={-1} className="min-h-0 flex-1 select-none overflow-auto bg-[rgb(var(--hh-s-tief,13_20_32))] outline-none" style={{ scrollbarWidth: "thin" }}>
      <div role="grid" aria-label={t("beat_grid", { name: pattern.name || t("piano_unnamed"), count: steps })} className="relative" style={width}>
        <div role="row" className="sticky top-0 z-[3] flex bg-[rgb(var(--hh-s-kopf,31_42_61))] text-[10px] text-[#9aa7bc]" style={{ height: HEAD_PX }}>
          <div role="columnheader" aria-label={t("beat_rows")} className="sticky left-0 z-[1] shrink-0 bg-[rgb(var(--hh-s-kopf,31_42_61))]" style={{ width: NAME_PX }} />
          {heads.map(({ kind, label }, i) => (
            <div key={i} role="columnheader" aria-label={t("beat_step", { step: i + 1 })} data-mark={kind} className={`min-w-0 flex-1 overflow-visible whitespace-nowrap border-l pl-0.5 leading-[18px] ${LINES[kind]} ${kind === "bar" ? "font-black text-[#e8eef8]" : ""}`}>
              {label || <span aria-hidden className="opacity-40">·</span>}
            </div>
          ))}
        </div>
        <div
          ref={body} onPointerDown={press} onPointerUp={() => { flush(); end() }} onPointerCancel={end}
          onPointerMove={(e) => { flush(); stroke.current?.to(cellAt(e), rows) }}
        >
          {rows.map((pitch) => (
            <BeatRow key={pitch} pitch={pitch} name={rowName(pitch, drums, i18n.language)} color={color} steps={steps} cells={cells.get(pitch) ?? ""} marks={marks} onSound={sound} />
          ))}
        </div>
        <div ref={lamp} aria-hidden data-lamp="" className="pointer-events-none absolute inset-y-0 z-[1] bg-white/25" style={{ left: NAME_PX, width: `calc((100% - ${NAME_PX}px) / ${steps})`, visibility: "hidden" }} />
      </div>
      <select
        aria-label={t("beat_row_add")} title={t("beat_row_add_hint")} value=""
        onChange={(e) => {
          const pitch = Number(e.target.value)
          keepRow(patternId, pitch)
          sound(pitch)
          requestAnimationFrame(() => root.current?.querySelector(`[data-pitch="${pitch}"]`)?.scrollIntoView({ block: "nearest", inline: "start" }))
        }}
        className={`sticky left-1.5 my-1 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,23_32_48))] px-1.5 py-0.5 text-xs text-[#9aa7bc] ${focus}`} style={{ width: NAME_PX - 12 }}
      >
        <option value="" disabled>{`+ ${t("beat_row_add")}`}</option>
        {moreRows(rows, drums).map((pitch) => <option key={pitch} value={pitch}>{rowName(pitch, drums, i18n.language)}</option>)}
      </select>
    </div>
  )
}

const LINES: Record<Mark["kind"], string> = { bar: "border-[#9aa7bc]", beat: "border-[rgb(var(--hh-s-rand-hover,70_97_127))]", "": "border-transparent" }

interface RowProps {
  pitch: number
  name: string
  color: string
  steps: number
  /** Siehe `rowCells` */
  cells: string
  /** Siehe `stepMarks`, als JSON */
  marks: string
  onSound: (pitch: number) => void
}

/** Nur Texte und Zahlen als Eigenschaften: So zeichnet React beim Malen allein die Zeile, die sich ändert. */
const BeatRow = memo(function BeatRow({ pitch, name, color, steps, cells, marks, onSound }: RowProps) {
  const { t } = useTranslation("tonstudio")
  const lines = useMemo(() => JSON.parse(marks) as Mark[], [marks])
  return (
    <div role="row" data-pitch={pitch} className="flex border-b border-[rgb(var(--hh-s-box,23_32_48))]" style={{ height: ROW_PX }}>
      <div role="rowheader" className="sticky left-0 z-[2] shrink-0 bg-[rgb(var(--hh-s-box,23_32_48))]" style={{ width: NAME_PX }}>
        <button type="button" title={t("beat_listen", { name })} onClick={() => onSound(pitch)} className={`block h-full w-full truncate px-2 text-left text-xs font-bold text-[#e8eef8] hover:bg-[#69d7ff]/15 ${focus}`}>{name}</button>
      </div>
      {readCells(cells, steps).map(({ velocity, off }, i) => {
        const label = velocity > 0 ? t("beat_cell_on", { name, step: i + 1, velocity }) : t("beat_cell", { name, step: i + 1 })
        const aside = off < 0 ? t("beat_early") : off > 0 ? t("beat_late") : ""
        return (
          <div
            key={i} role="gridcell" aria-selected={velocity > 0} aria-label={aside ? `${label}. ${aside}` : label} title={aside || undefined} data-step={i} data-off={off || undefined}
            className={`relative min-w-0 flex-1 cursor-pointer touch-pan-y border-l p-px hover:bg-[#69d7ff]/20 ${LINES[lines[i]?.kind ?? ""]} ${lines[i]?.even ? "bg-white/[0.07]" : ""}`}
          >
            <div className="h-full rounded-[3px] bg-white/[0.06]">
              {velocity > 0 && <div className="h-full rounded-[3px]" style={{ backgroundColor: color, opacity: 0.25 + (0.75 * velocity) / 127 }} />}
            </div>
            {off !== 0 && <span aria-hidden className={`absolute inset-y-1 w-[3px] rounded-full bg-white ${off < 0 ? "left-0.5" : "right-0.5"}`} />}
          </div>
        )
      })}
    </div>
  )
})

/** Lässt den laufenden Schritt leuchten. Bewegt wird nur ein Element, React zeichnet dabei nichts. */
function useLamp(lamp: { current: HTMLDivElement | null }, roll: Roll): void {
  const playing = usePlayer((s) => s.state === "playing")
  useEffect(() => {
    const el = lamp.current!
    const { part, pattern, origin } = roll
    let frame = 0
    let shown = -1
    const show = (step: number) => {
      if (step === shown) return
      shown = step
      el.dataset.lamp = step < 0 ? "" : `${step}`
      el.style.visibility = step < 0 ? "hidden" : "visible"
      if (step >= 0) el.style.transform = `translateX(${step * 100}%)`
    }
    const run = () => {
      frame = requestAnimationFrame(run)
      const now = position()
      const inside = now >= part.tick_start && now < part.tick_start + part.length
      show(inside ? Math.min(pattern.grid.steps - 1, Math.floor(((now - origin) % pattern.length) / stepTicks(pattern))) : -1)
    }
    if (playing) run()
    else el.style.visibility = "hidden"
    return () => cancelAnimationFrame(frame)
  }, [lamp, roll, playing])
}
