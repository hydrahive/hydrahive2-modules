import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { TRIPLET_SWING } from "../../edit/quantize"
import { Slider } from "../Slider"
import { useStudio } from "../store"
import { countDoubles, dropDoubles, grooveSources, humanize, quantize, takeGroove, type GridKind, type NoteValue } from "./noteCommands"
import type { Roll } from "./roll"
import { GridPick, Group, PICK, Row, useKept } from "./ToolWindow"

/** Alle Anteile in Prozent, Streuungen in Ticks und Stufen */
const START = {
  value: "1/16" as NoteValue, kind: "straight" as GridKind, strength: 100, swing: 0, starts: true, ends: false,
  source: "", timing: 100, loudness: 100, ticks: 10, velocity: 8, length: 0,
}

/** Inhalt des Fensters „Quantisieren“. Die Werte überdauern das Schließen. */
export function QuantizePanel({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const [v, onChange] = useKept("quantize", START)
  const { pattern, part } = roll
  const doubles = useMemo(() => countDoubles(pattern), [pattern])
  const sources = useMemo(() => (song ? grooveSources(song, part.pattern_id) : []), [song, part.pattern_id])
  const source = sources.find((s) => s.patternId === v.source) ?? sources[0]
  const empty = pattern.notes.length === 0
  const grid = { value: v.value, kind: v.kind }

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

  return (
    <div className="grid grid-cols-2 gap-x-5">
      <Group title={t("quantize")}>
        <Row label={t("grid_value")}>
          <GridPick value={grid} onChange={onChange} />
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
                <select aria-label={t("groove_from")} title={t("groove_about")} value={source.patternId} onChange={(e) => onChange({ source: e.target.value })} className={`w-40 ${PICK}`}>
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
  )
}
