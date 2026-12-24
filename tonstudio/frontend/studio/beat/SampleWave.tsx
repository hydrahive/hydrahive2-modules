import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Pad } from "../../types"
import { Field } from "../Field"
import { grab } from "../history"
import { useStudio } from "../store"
import { parseSigned } from "../TrackInspector"
import { closeUp, type Edge } from "./sampleModel"
import { loadWave, MAX_WAVE_S, peaks, type Wave } from "./waveData"

type Range = Pick<Pad, "source_rel" | "start_s" | "end_s">
interface Props {
  range: Range
  /** Anfang oder Ende verschoben, `total`: Länge der Datei */
  onTrim: (edge: Edge, seconds: number, total: number | null) => void
  onWhole: () => void
  /** Länge laut Bibliothek */
  duration: number | null
  /** Eingefroren: nur ansehen */
  locked: boolean
}

const COLUMNS = 360
/** So nah am Griff bleibt er beim Anfassen stehen, weiter weg springt er zum Zeiger. */
const NEAR_PX = 10
/** Jedes Anfassen ist ein eigener Schritt. */
const ALWAYS = -1
const isSeconds = (text: string) => parseSigned(text) >= 0

/** Wellenform mit Anfang und Ende zum Ziehen, dazu beide als Zahl. Mit `key` je Zeile und Datei benutzen. */
export function SampleWave({ range, onTrim, onWhole, duration, locked }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const projectId = useStudio((s) => s.projectId)
  const { source_rel, start_s, end_s } = range
  const long = (duration ?? 0) > MAX_WAVE_S
  const [wave, setWave] = useState<Wave | null | "failed">(null)
  const [zoom, setZoom] = useState<{ from: number; to: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const held = useRef<{ edge: Edge; offset: number } | null>(null)
  useEffect(() => {
    if (long) return
    let gone = false
    loadWave(projectId, source_rel).then((w) => { if (!gone) setWave(w) }, () => { if (!gone) setWave("failed") })
    return () => { gone = true }
  }, [projectId, source_rel, long])

  const data = wave === "failed" ? null : wave
  const total = data?.duration ?? duration
  const { from, to } = zoom ?? { from: 0, to: total ?? 0 }
  const shape = useMemo(() => {
    if (!data) return ""
    const all = peaks(data, from, to, COLUMNS)
    return `M0 1${all.map((p, x) => `L${x} ${1 - p}`).join("")}L${COLUMNS} 1${all.map((p, x) => `L${x} ${1 + p}`).reverse().join("")}Z`
  }, [data, from, to])
  const end = Math.min(end_s ?? Infinity, total ?? Infinity)
  const place = (seconds: number) => (to > from ? Math.min(1, Math.max(0, (seconds - from) / (to - from))) : 0)
  const percent = (seconds: number) => `${place(seconds) * 100}%`

  function drag(e: PointerEvent) {
    if (!held.current || total === null) return
    const r = box.current!.getBoundingClientRect()
    const way = (e.clientX - held.current.offset - r.left) / r.width
    // Am Rand der Ansicht geht es nicht weiter. Der rechte Rand ist ohne Vergrößerung der Schluss der Datei.
    const seconds = way >= 1 ? to : from + Math.max(0, way) * (to - from)
    onTrim(held.current.edge, seconds, total)
  }
  function press(e: PointerEvent) {
    if (e.button !== 0 || locked || total === null) return
    const r = box.current!.getBoundingClientRect()
    const far = (seconds: number) => e.clientX - r.left - place(seconds) * r.width
    const [a, b] = [far(start_s), far(end)]
    const edge: Edge = Math.abs(a) === Math.abs(b) ? (b >= 0 ? "end" : "start") : Math.abs(a) < Math.abs(b) ? "start" : "end"
    const offset = edge === "start" ? a : b
    e.currentTarget.setPointerCapture(e.pointerId)
    grab(ALWAYS)
    held.current = { edge, offset: Math.abs(offset) <= NEAR_PX ? offset : 0 }
    if (Math.abs(offset) > NEAR_PX) drag(e)
  }
  const drop = () => { held.current = null }

  const number = (seconds: number) => seconds.toLocaleString(i18n.language, { maximumFractionDigits: 3, useGrouping: false })
  const field = (edge: Edge, label: string, value: number | null) => (
    <Field
      label={label} hint={t("sample_seconds_hint")} value={value === null || !Number.isFinite(value) ? t("sample_end_file") : number(value)} valid={isSeconds}
      onCommit={(text) => { grab(ALWAYS); onTrim(edge, parseSigned(text), total) }}
      onStep={value === null || !Number.isFinite(value) ? undefined : (d, big) => onTrim(edge, value + d * (big ? 0.1 : 0.01), total)}
    />
  )
  return (
    <div role="group" aria-label={t("sample_range")} className="flex flex-col gap-1.5">
      <div
        ref={box} data-wave={long ? "long" : wave === null ? "loading" : wave === "failed" ? "failed" : "ready"} title={t("sample_range_hint")}
        onPointerDown={press} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}
        className={`relative h-16 touch-none select-none overflow-hidden rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] ${locked || total === null ? "" : "cursor-ew-resize"}`}
      >
        {shape && <svg aria-hidden viewBox={`0 0 ${COLUMNS} 2`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full"><path d={shape} fill="#69d7ff" /></svg>}
        {!data && <p role="status" className="absolute inset-0 grid place-items-center px-2 text-center">{long ? t("sample_wave_long") : wave === null ? t("sample_wave_loading") : t("sample_wave_failed")}</p>}
        {total !== null && (
          <>
            <span aria-hidden className="absolute inset-y-0 left-0 bg-black/60" style={{ width: percent(start_s) }} />
            <span aria-hidden className="absolute inset-y-0 right-0 bg-black/60" style={{ left: percent(end) }} />
            {start_s >= from && start_s <= to && <span aria-hidden data-edge="start" className="absolute inset-y-0 w-[3px] bg-white" style={{ left: `min(${percent(start_s)}, 100% - 3px)` }} />}
            {end >= from && end <= to && <span aria-hidden data-edge="end" className="absolute inset-y-0 w-[3px] -translate-x-full bg-[#fbbf24]" style={{ left: `max(${percent(end)}, 3px)` }} />}
          </>
        )}
      </div>
      {/* Untereinander: Nebeneinander wären die Felder zu schmal für drei Nachkommastellen. */}
      {field("start", t("sample_start"), start_s)}
      {field("end", t("sample_end"), end_s ?? total)}
      <div className="flex gap-1">
        <CockpitButton className="px-2 py-1" aria-pressed={zoom !== null} tone={zoom ? "primary" : "default"} disabled={!data} title={t("sample_zoom_hint")} onClick={() => setZoom(zoom || !data ? null : closeUp(range, data.duration))}>{t("sample_zoom")}</CockpitButton>
        <CockpitButton className="px-2 py-1" title={t("sample_whole_hint")} onClick={() => { setZoom(null); onWhole() }}>{t("sample_whole")}</CockpitButton>
      </div>
    </div>
  )
}
