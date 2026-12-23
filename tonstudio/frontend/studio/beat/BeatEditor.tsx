import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { stepTicks } from "../../edit/beat"
import { padOf } from "../../edit/pads"
import { displayName } from "../../libraryView"
import { VELOCITY, type Roll } from "../piano/roll"
import { openWindow } from "../piano/toolWindows"
import { useRoll } from "../piano/useRoll"
import { audition, position, usePlayer } from "../player"
import { useStudio } from "../store"
import { BeatStroke, keepRow, toggleAccent, type CellAt } from "./beatActions"
import { BeatLane } from "./BeatLane"
import { BeatRow } from "./BeatRow"
import { CELL_MIN_PX, focus, HEAD_PX, LANE_PX, LINES, NAME_PX, ROW_PX } from "./beatLook"
import { moreRows, quietRows, readCells, rowCells, stepMarks, type Mark } from "./beatModel"
import { BeatTools } from "./BeatTools"
import { rowName } from "./drumNames"
import { pickRow, useBeatLane } from "./laneStore"
import { useRowChoice } from "./rowChoice"
import { RowSwing, type SwingSpot } from "./RowSwing"
import { findSample, useSamples } from "./sampleStore"

/** Kopf, vier Zeilen und die Leiste: Ab dieser Höhe steht sie von selbst offen. */
const ROOM_PX = HEAD_PX + 4 * ROW_PX + LANE_PX

/** Beatcomputer des ausgewählten Blocks. `tools`: Platz für die Kopfzeile neben den Reitern */
export function BeatEditor({ tools }: { tools: HTMLElement | null }) {
  const { t } = useTranslation("tonstudio")
  const found = useRoll()
  useEffect(() => () => openWindow(null), [])          // sonst ginge es beim nächsten Öffnen von selbst wieder auf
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
  const { rows, chosen } = useRowChoice(roll)
  const library = useLibrary(track.pads !== undefined)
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
  const quiet = quietRows(pattern)
  const [swingAt, setSwingAt] = useState<SwingSpot | null>(null)
  const trackId = track.id
  useLamp(lamp, roll)
  const sound = useCallback((pitch: number) => void audition(trackId, pitch, VELOCITY), [trackId])
  const pickName = useCallback((pitch: number) => { pickRow(pitch); sound(pitch) }, [sound])
  const roomy = useRoomy(root)
  const laneOpen = useBeatLane((s) => s.open) ?? roomy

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
    pickRow(at.pitch)
    next.to(at, rows)
    // Bei laufender Wiedergabe hört man die Note ohnehin an ihrer Stelle.
    if (next.fills && usePlayer.getState().state !== "playing") sound(at.pitch)
  }
  function press(e: PointerEvent) {
    if (e.button !== 0 || !(e.target as Element).closest("[data-step]")) return
    const at = cellAt(e)
    const filled = readCells(cells.get(at.pitch) ?? "", steps)[at.step].velocity > 0
    if (e.shiftKey && filled) {
      pickRow(at.pitch)
      return toggleAccent(patternId, at)
    }
    e.currentTarget.setPointerCapture(e.pointerId)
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
    <div ref={root} data-beat tabIndex={-1} className="min-h-0 flex-1 select-none overflow-auto bg-[rgb(var(--hh-s-tief,13_20_32))] outline-none" style={{ scrollbarWidth: "thin", scrollPaddingBottom: laneOpen ? LANE_PX : ROW_PX }}>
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
          {rows.map((pitch) => {
            const own = pattern.grid.rows?.[pitch]
            const pad = padOf(track, pitch)
            const item = pad && findSample(library, pad.source_rel)
            return (
              <BeatRow
                key={pitch} patternId={patternId} pitch={pitch} name={rowName(pitch, drums, i18n.language)} color={color} steps={steps} cells={cells.get(pitch) ?? ""} marks={marks}
                mute={own?.mute ?? false} solo={own?.solo ?? false} swing={own?.swing} quiet={quiet(pitch)} chosen={pitch === chosen} onSound={pickName} onSwing={setSwingAt}
                sample={pad && (item ? displayName(item, (date) => t("song_from", { date })) : t("sample"))} lost={pad !== undefined && library !== null && !item}
              />
            )
          })}
        </div>
        <div ref={lamp} aria-hidden data-lamp="" className="pointer-events-none absolute inset-y-0 z-[1] bg-white/25" style={{ left: NAME_PX, width: `calc((100% - ${NAME_PX}px) / ${steps})`, visibility: "hidden" }} />
      </div>
      <select
        aria-label={t("beat_row_add")} title={t("beat_row_add_hint")} value=""
        onChange={(e) => {
          const pitch = Number(e.target.value)
          keepRow(patternId, pitch)
          pickRow(pitch)
          sound(pitch)
          requestAnimationFrame(() => root.current?.querySelector(`[data-pitch="${pitch}"]`)?.scrollIntoView({ block: "nearest", inline: "start" }))
        }}
        className={`sticky left-1.5 my-1 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,23_32_48))] px-1.5 py-0.5 text-xs text-[#9aa7bc] ${focus}`} style={{ width: NAME_PX - 12 }}
      >
        <option value="" disabled>{`+ ${t("beat_row_add")}`}</option>
        {moreRows(rows, drums).map((pitch) => <option key={pitch} value={pitch}>{rowName(pitch, drums, i18n.language)}</option>)}
      </select>
      <BeatLane patternId={patternId} pattern={pattern} pitch={chosen} name={rowName(chosen, drums, i18n.language)} color={color} heads={heads} open={laneOpen} />
      {swingAt?.patternId === patternId && (
        <RowSwing key={swingAt.pitch} spot={swingAt} name={rowName(swingAt.pitch, drums, i18n.language)} own={pattern.grid.rows?.[swingAt.pitch]?.swing} grid={pattern.grid.swing} onClose={() => setSwingAt(null)} />
      )}
    </div>
  )
}

/** Bibliothek des Projekts, sobald die Spur eigene Samples hat: Daher kommen deren Namen. */
function useLibrary(needed: boolean) {
  const projectId = useStudio((s) => s.projectId)
  const { load } = useSamples.getState()
  useEffect(() => { if (needed) void load(projectId) }, [needed, load, projectId])
  return useSamples((s) => (s.projectId === projectId ? s.items : null))
}

/** Ist im Editor Platz für vier Zeilen und die offene Leiste? */
function useRoomy(root: { current: HTMLDivElement | null }): boolean {
  const [roomy, setRoomy] = useState(false)
  useLayoutEffect(() => {
    const el = root.current!
    const measure = () => setRoomy(el.clientHeight >= ROOM_PX)
    measure()
    const size = new ResizeObserver(measure)
    size.observe(el)
    return () => size.disconnect()
  }, [root])
  return roomy
}

/** Lässt den laufenden Schritt leuchten. Bewegt wird nur ein Element, React zeichnet dabei nichts. */
function useLamp(lamp: { current: HTMLDivElement | null }, roll: Roll): void {
  const playing = usePlayer((s) => s.state === "playing")
  useEffect(() => {
    const el = lamp.current!
    const { part, pattern, origin, loose } = roll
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
      const inside = !loose && now >= part.tick_start && now < part.tick_start + part.length
      show(inside ? Math.min(pattern.grid.steps - 1, Math.floor(((now - origin) % pattern.length) / stepTicks(pattern))) : -1)
    }
    if (playing) run()
    else el.style.visibility = "hidden"
    return () => cancelAnimationFrame(frame)
  }, [lamp, roll, playing])
}
