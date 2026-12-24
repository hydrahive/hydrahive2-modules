import { SlidersHorizontal } from "lucide-react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { barAt, barStart } from "../../core/bars"
import type { RecordMode } from "../../edit/record"
import type { Song, Track } from "../../types"
import { songEnd } from "../facts"
import { Field } from "../Field"
import { NOTE_VALUES, type GridChoice, type GridKind, type NoteValue } from "../piano/noteCommands"
import { openWindow, useToolWindow } from "../piano/toolWindows"
import { GridPick, Group, PICK, Row, ToolWindow } from "../piano/ToolWindow"
import { usePlayer } from "../player"
import { Slider } from "../Slider"
import { MicOptions } from "./MicOptions"
import { DELAY_MAX, DELAY_MIN, setRecordOptions, useRecorder } from "./recorderState"

export const RECORD_MODES: readonly RecordMode[] = ["overdub", "replace", "takes"]
const MAX_BAR = 9999
const isBar = (text: string) => /^[1-9]\d{0,3}$/.test(text)

/** Knopf und Fenster: Art der Aufnahme und Raster oder das Mikrofon, dazu Ein- und Ausstieg und Ausgleich. Gilt ab der nächsten Aufnahme. */
export function RecordOptions({ song, kind }: { song: Song; kind: Track["kind"] }) {
  const { t } = useTranslation("tonstudio")
  const open = useToolWindow((s) => s.open === "record")
  return (
    <ToolWindow
      label={t("record_options")} hint={t("record_options_hint")} icon={<SlidersHorizontal size={14} aria-hidden />} width={360} open={open} onOpen={(on) => openWindow(on ? "record" : null)}
      title={<p className="font-black text-[#e8eef8]">{t("record_options")}</p>}
    >{kind === "audio" ? <MicOptions /> : <NoteOptions />}<Options song={song} mic={kind === "audio"} /></ToolWindow>
  )
}

/** Nur für gespielte Noten */
function NoteOptions() {
  const { t } = useTranslation("tonstudio")
  const { mode, quantize } = useRecorder()
  const kind: GridKind = quantize?.triplet ? "triplet" : quantize?.dotted ? "dotted" : "straight"
  const value = (Object.keys(NOTE_VALUES) as NoteValue[]).find((v) => NOTE_VALUES[v] === quantize?.step) ?? "1/16"
  const strength = Math.round((quantize?.strength ?? 1) * 100)
  const grid = (change: Partial<GridChoice & { strength: number }>) => {
    const next = { value, kind, strength, ...change }
    setRecordOptions({ quantize: { step: NOTE_VALUES[next.value], triplet: next.kind === "triplet", dotted: next.kind === "dotted", strength: next.strength / 100 } })
  }
  return (
    <>
      <Group title={t("record_mode")}>
        <select aria-label={t("record_mode")} value={mode} onChange={(e) => setRecordOptions({ mode: e.target.value as RecordMode })} className={`${PICK} w-full`}>
          {RECORD_MODES.map((m) => <option key={m} value={m}>{t(`record_mode_${m}`)}</option>)}
        </select>
        <p>{t(`record_mode_hint_${mode}`)}</p>
      </Group>
      <Group title={t("record_grid")}>
        <label className="flex items-center gap-2"><input type="checkbox" checked={quantize !== undefined} onChange={(e) => (e.target.checked ? grid({}) : setRecordOptions({ quantize: undefined }))} />{t("record_grid_on")}</label>
        {quantize && (
          <>
            <Row label={t("record_grid_value")}><GridPick value={{ value, kind }} onChange={grid} /></Row>
            <Row label={t("record_grid_strength")}><Slider label={t("record_grid_strength")} value={strength} min={0} max={100} step={5} reset={100} spoken={`${strength} %`} shown={`${strength} %`} hint={t("record_grid_strength_hint")} className="w-28" onChange={(n) => grid({ strength: n })} /></Row>
          </>
        )}
      </Group>
    </>
  )
}

/** Gilt für Noten und Mikrofon */
function Options({ song, mic }: { song: Song; mic: boolean }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { range, delayMs } = useRecorder()
  const loop = usePlayer((s) => s.loop)
  const map = song.signature_map
  const bars = range && { from: barAt(map, range.from).bar, to: barAt(map, range.to - 1).bar }
  const setBars = (from: number, to: number) => {
    const [a, b] = [from, to].map((n) => Math.min(MAX_BAR, Math.max(1, n)))
    setRecordOptions({ range: { from: barStart(map, a), to: barStart(map, b + 1) } })
  }
  const ms = `${delayMs.toLocaleString(i18n.language, { signDisplay: "exceptZero" })} ms`
  return (
    <>
      <Group title={t("record_range")}>
        <label className="flex items-center gap-2">
          <input
            type="checkbox" checked={range !== undefined}
            onChange={(e) => (e.target.checked ? setBars(1, barAt(map, Math.max(0, songEnd(song) - 1)).bar) : setRecordOptions({ range: undefined }))}
          />{t("record_range_on")}
        </label>
        {bars && (
          <>
            <Field label={t("record_range_from")} value={`${bars.from}`} valid={isBar} onCommit={(text) => setBars(Number(text), Math.max(Number(text), bars.to))} onStep={(d) => setBars(Math.min(bars.to, bars.from + d), bars.to)} />
            <Field label={t("record_range_to")} value={`${bars.to}`} valid={isBar} onCommit={(text) => setBars(Math.min(Number(text), bars.from), Number(text))} onStep={(d) => setBars(bars.from, Math.max(bars.from, bars.to + d))} />
            {loop && <CockpitButton className="px-2 py-1" onClick={() => setRecordOptions({ range: { from: Math.round(loop.from), to: Math.round(loop.to) } })}>{t("record_range_loop")}</CockpitButton>}
          </>
        )}
      </Group>
      <Group title={t("record_delay")}>
        <Slider label={t("record_delay")} value={delayMs} min={DELAY_MIN} max={DELAY_MAX} step={1} reset={0} spoken={ms} shown={ms} hint={t("zero_hint")} className="w-52" onChange={(n) => setRecordOptions({ delayMs: n })} />
        <p>{mic ? t("mic_delay_hint") : t("record_delay_hint")}</p>
      </Group>
    </>
  )
}
