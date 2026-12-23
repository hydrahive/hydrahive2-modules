import { X } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { TRIPLET_SWING } from "../../edit/quantize"
import { Slider } from "../Slider"
import { useStudio } from "../store"
import { countDoubles, dropDoubles, GRID_KINDS, grooveSources, humanize, NOTE_VALUES, quantize, takeGroove, type GridKind, type NoteValue } from "./noteCommands"
import { NoteScope } from "./NoteScope"
import type { Roll } from "./roll"

/** Alle Anteile in Prozent, Streuungen in Ticks und Stufen */
const START = {
  value: "1/16" as NoteValue, kind: "straight" as GridKind, strength: 100, swing: 0, starts: true, ends: false,
  source: "", timing: 100, loudness: 100, ticks: 10, velocity: 8, length: 0,
}
type Settings = typeof START

const GAP = 8
const select = "min-w-0 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-0.5 text-xs text-[#e8eef8]"

/** Knopf und Fenster „Quantisieren“. Das Fenster bleibt offen: So lassen sich Noten wählen und Werte ausprobieren. */
export function QuantizeMenu({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState(START)
  const button = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  return (
    <>
      <CockpitButton
        ref={button} className="px-2 py-0.5" tone={open ? "primary" : "default"} aria-haspopup="dialog" aria-expanded={open} title={t("quantize_hint")}
        onClick={() => setOpen(!open)}
      >{t("quantize")}</CockpitButton>
      {open && <Panel roll={roll} anchor={button} settings={settings} onChange={(change) => setSettings({ ...settings, ...change })} onClose={close} />}
    </>
  )
}

interface PanelProps {
  roll: Roll
  anchor: { current: HTMLElement | null }
  settings: Settings
  onChange: (change: Partial<Settings>) => void
  onClose: () => void
}

function Panel({ roll, anchor, settings: v, onChange, onClose }: PanelProps) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: 0, top: 0 })
  const { pattern, part } = roll
  const doubles = useMemo(() => countDoubles(pattern), [pattern])
  const sources = useMemo(() => (song ? grooveSources(song, part.pattern_id) : []), [song, part.pattern_id])
  const source = sources.find((s) => s.patternId === v.source) ?? sources[0]
  const empty = pattern.notes.length === 0
  const grid = { value: v.value, kind: v.kind }

  // Über dem Knopf, damit die Noten frei bleiben. Reicht der Platz nicht, rückt das Fenster ins Bild.
  useLayoutEffect(() => {
    const place = () => {
      const { left, top } = anchor.current!.getBoundingClientRect()
      const { offsetWidth: width, offsetHeight: height } = box.current!
      const fit = (value: number, most: number) => Math.max(GAP, Math.min(value, most - GAP))
      setAt({ left: fit(left, window.innerWidth - width), top: fit(top - height - GAP, window.innerHeight - height) })
    }
    place()
    const size = new ResizeObserver(place)
    size.observe(box.current!)
    size.observe(document.body)
    return () => size.disconnect()
  }, [anchor])
  useEffect(() => box.current!.focus(), [])

  const percent = (label: string, key: "strength" | "swing" | "timing" | "loudness", hint: string, reset: number) => (
    <Row label={label}>
      <Slider
        label={label} value={v[key]} min={0} max={100} step={1} reset={reset} spoken={`${v[key]} %`} shown={`${v[key]} %`} hint={`${hint} ${t("slider_reset")}`}
        className="w-28" onChange={(value) => onChange({ [key]: value })}
      />
    </Row>
  )
  const spread = (label: string, key: "ticks" | "velocity" | "length", max: number, spoken: string) => (
    <Row label={label}>
      <Slider
        label={label} value={v[key]} min={0} max={max} step={1} reset={START[key]} spoken={spoken} shown={`±${v[key]}`} hint={t("slider_reset")}
        className="w-28" onChange={(value) => onChange({ [key]: value })}
      />
    </Row>
  )
  const edge = (label: string, key: "starts" | "ends") => (
    <label className="flex items-center gap-1 text-[#e8eef8]">
      <input type="checkbox" checked={v[key]} onChange={(e) => onChange({ [key]: e.target.checked })} className="accent-[#69d7ff]" />{label}
    </label>
  )

  return createPortal(
    <div
      ref={box} data-piano-tools role="dialog" aria-label={t("quantize")} tabIndex={-1} style={at}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return
        e.preventDefault()
        e.stopPropagation()           // hebt sonst auch die Auswahl der Noten auf
        onClose()
      }}
      className="fixed z-40 max-h-[calc(100vh-16px)] w-[640px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[6px] border border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-kopf,31_42_61))] p-3 text-xs text-[#9aa7bc] shadow-xl shadow-black/50 outline-none"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <NoteScope roll={roll} />
        <button type="button" aria-label={t("quantize_close")} title={t("quantize_close")} onClick={onClose} className="rounded-[4px] p-0.5 hover:text-[#e8eef8]"><X size={14} aria-hidden /></button>
      </div>
      <div className="grid grid-cols-2 gap-x-5">
        <Group title={t("quantize")}>
          <Row label={t("grid_value")}>
            <select aria-label={t("grid_value")} value={v.value} onChange={(e) => onChange({ value: e.target.value as NoteValue })} className={select}>
              {Object.keys(NOTE_VALUES).map((value) => <option key={value}>{value}</option>)}
            </select>
            <select aria-label={t("grid_kind")} value={v.kind} onChange={(e) => onChange({ kind: e.target.value as GridKind })} className={select}>
              {GRID_KINDS.map((kind) => <option key={kind} value={kind}>{t(`grid_${kind}`)}</option>)}
            </select>
          </Row>
          {percent(t("quantize_strength"), "strength", t("quantize_strength_hint"), 100)}
          {v.kind === "straight"
            ? percent(t("quantize_swing"), "swing", t("quantize_swing_hint"), Math.round(TRIPLET_SWING * 100))
            : <Row label={t("quantize_swing")}><span>{t("quantize_swing_off")}</span></Row>}
          <Row label={t("quantize_edges")}>{edge(t("quantize_starts"), "starts")}{edge(t("quantize_ends"), "ends")}</Row>
          <CockpitButton
            tone="primary" disabled={empty || (!v.starts && !v.ends)}
            onClick={() => quantize(roll, { ...grid, strength: v.strength / 100, swing: v.kind === "straight" ? v.swing / 100 : 0, starts: v.starts, ends: v.ends })}
          >{t("quantize_apply")}</CockpitButton>
          <div role="status" data-doubles={doubles} className={`mt-1 flex min-h-12 items-center justify-between gap-2 ${doubles > 0 ? "text-[#fbbf24]" : ""}`}>
            <span>{doubles > 0 ? t("doubles_found", { count: doubles }) : t("doubles_none")}</span>
            {doubles > 0 && <CockpitButton className="shrink-0 px-2 py-1" onClick={() => dropDoubles(roll, true)}>{t("doubles_remove", { count: doubles })}</CockpitButton>}
          </div>
        </Group>
        <div>
          <Group title={t("groove")}>
            {!source ? <p>{t("groove_none")}</p> : (
              <>
                <Row label={t("groove_from")}>
                  <select aria-label={t("groove_from")} title={t("groove_about")} value={source.patternId} onChange={(e) => onChange({ source: e.target.value })} className={`w-40 ${select}`}>
                    {sources.map((s) => <option key={s.patternId} value={s.patternId}>{s.track || t("track_unnamed")} · {s.name || t("piano_unnamed")}</option>)}
                  </select>
                </Row>
                {percent(t("groove_timing"), "timing", t("groove_about"), 100)}
                {percent(t("groove_velocity"), "loudness", t("groove_about"), 100)}
                <CockpitButton
                  disabled={empty || (v.timing === 0 && v.loudness === 0)}
                  onClick={() => takeGroove(roll, source.patternId, grid, { timing: v.timing / 100, velocity: v.loudness / 100 })}
                >{t("groove_apply")}</CockpitButton>
              </>
            )}
          </Group>
          <Group title={t("humanize")}>
            {spread(t("humanize_ticks"), "ticks", 60, t("ticks_spoken", { count: v.ticks }))}
            {spread(t("humanize_velocity"), "velocity", 40, t("velocity_spoken", { count: v.velocity }))}
            {spread(t("humanize_length"), "length", 120, t("ticks_spoken", { count: v.length }))}
            <CockpitButton
              disabled={empty || (v.ticks === 0 && v.velocity === 0 && v.length === 0)} title={t("humanize_hint")}
              onClick={() => humanize(roll, { ticks: v.ticks, velocity: v.velocity, length: v.length })}
            >{t("humanize_apply")}</CockpitButton>
          </Group>
        </div>
      </div>
    </div>,
    document.body,
  )
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div role="group" aria-label={title} className="mb-2 flex flex-col items-start gap-1.5">
    <p className="font-black text-[#e8eef8]">{title}</p>
    {children}
  </div>
)
const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-6 w-full items-center gap-2"><span aria-hidden className="w-28 shrink-0">{label}</span>{children}</div>
)
