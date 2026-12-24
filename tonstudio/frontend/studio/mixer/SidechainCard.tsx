import { memo } from "react"
import { useTranslation } from "react-i18next"
import { applySidechainPreset, resetSidechain, setSidechain, sidechainOf, switchSidechain, type SidechainPreset } from "../../edit/dynamics"
import { DYNAMICS, SIDECHAIN, type Sidechain } from "../../edit/dynamicsModel"
import type { Channel } from "../../edit/effects"
import { patternsOf } from "../../edit/limits"
import type { MidiTrack } from "../../types"
import { moreRows } from "../beat/beatModel"
import { rowName } from "../beat/drumNames"
import { useRowSamples } from "../beat/rowSamples"
import { PICK } from "../piano/ToolWindow"
import { useStudio } from "../store"
import type { FieldName, FieldRange } from "./fxFields"
import { DialRow, FxSwitch, Line, ResetButton } from "./fxParts"
import { SIDECHAIN_PRESET_IDS, sidechainPreset } from "./fxPresets"

/** Seitenkette eines Kanalzugs: Er weicht aus, wenn eine andere Spur spielt. */
export const SidechainCard = memo(function SidechainCard({ channel }: { channel: Channel }) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const value = useStudio((s) => (s.song ? sidechainOf(s.song, channel) : SIDECHAIN))
  const tracks = useStudio((s) => s.song?.tracks)
  const others = (tracks ?? []).filter((x) => !(channel.kind === "track" && x.id === channel.id))
  const source = others.find((x) => x.id === value.source)
  const title = t("sidechain")
  const merge = `sidechain ${channel.kind} ${channel.id}`

  /** Wie bei den Effekten: Wer etwas einstellt, will es hören. */
  const turn = (patch: Partial<Sidechain>, field: string) => change("sidechain_value", (s) => setSidechain(s, channel, { ...patch, on: true }), `${merge} ${field}`)
  function pickSource(id: string) {
    if (id === "") change("sidechain_source", (s) => setSidechain(s, channel, { source: null }))
    else change("sidechain_source", (s) => setSidechain(s, channel, { source: id, on: true }))
  }
  return (
    <section data-sidechain aria-label={title} title={t("sidechain_hint")} className={`rounded-[4px] border bg-[rgb(var(--hh-s-innen,17_24_39))] p-2 min-[600px]:col-span-2 ${value.on ? "border-[#69d7ff]/60" : "border-[rgb(var(--hh-s-rand,42_54_75))]"}`}>
      <div className="mb-1.5 flex items-center gap-1.5">
        <FxSwitch name={title} on={value.on} onSwitch={(on) => change("sidechain_switch", (s) => switchSidechain(s, channel, on))} />
        <select
          data-preset="sidechain" aria-label={t("fx_preset_pick", { name: title })} title={t("fx_preset_pick", { name: title })} value={sidechainPreset(value)} className={`${PICK} w-36`}
          onChange={(e) => change("sidechain_preset", (s) => applySidechainPreset(s, channel, e.target.value as SidechainPreset))}
        >
          <option value="" disabled>{t("fx_preset_own")}</option>
          {SIDECHAIN_PRESET_IDS.map((id) => <option key={id} value={id}>{t(`sidechain_preset_${id}`)}</option>)}
        </select>
        <ResetButton name={title} disabled={value === SIDECHAIN} onClick={() => change("sidechain_reset", (s) => resetSidechain(s, channel))} />
      </div>
      <div className="grid gap-x-4 gap-y-1.5 min-[600px]:grid-cols-2">
        <div>
          <Line label={t("sidechain_source")}>
            <select data-source aria-label={`${title}: ${t("sidechain_source")}`} value={source?.id ?? (value.source === null ? "" : "lost")} onChange={(e) => pickSource(e.target.value)} className={`${PICK} col-span-2`}>
              <option value="">{t("sidechain_none")}</option>
              {!source && value.source !== null && <option value="lost" disabled>{t("sidechain_lost")}</option>}
              {others.map((x) => <option key={x.id} value={x.id}>{x.name || t("track_unnamed")}</option>)}
            </select>
          </Line>
          {source?.kind === "midi" && <PitchPick key={source.id} track={source} pitch={value.pitch} onPick={(pitch) => change("sidechain_value", (s) => setSidechain(s, channel, { pitch, on: true }))} />}
          {source?.kind === "audio" && <p className="py-1">{t("sidechain_audio")}</p>}
          {!source && <p data-rests className="py-1 text-[#e8eef8]">{value.source === null ? t("sidechain_rests") : t("sidechain_rests_lost")}</p>}
        </div>
        <div className={value.on ? "" : "opacity-60"}>
          {(Object.entries(DYNAMICS.sidechain) as ["amount_db" | "attack_ms" | "release_ms", FieldRange][]).map(([field, range]) => (
            <DialRow
              key={field} label={t(`fx_field_${field}`)} name={`${title}: ${t(`fx_field_${field}`)}`} field={field satisfies FieldName} range={range} value={value[field]}
              onChange={(next) => { if (next !== value[field]) turn({ [field]: next }, field) }}
            />
          ))}
        </div>
      </div>
    </section>
  )
})

/** Jede Note oder nur eine Tonhöhe, wie sie im Pattern steht. Was die Spur benutzt, steht oben. */
function PitchPick({ track, pitch, onPick }: { track: MidiTrack; pitch: number | null; onPick: (pitch: number | null) => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const patterns = useStudio((s) => s.song?.patterns)
  const samples = useRowSamples(track)
  const { drums } = track.instrument
  const played = patternsOf(track).flatMap((id) => patterns?.[id]?.notes.map((note) => note[2]) ?? [])
  const used = [...new Set(pitch === null ? played : [...played, pitch])].sort((a, b) => a - b)
  const option = (p: number) => <option key={p} value={p}>{samples(p).sample ?? rowName(p, drums, i18n.language)}</option>
  return (
    <Line label={t("sidechain_pitch")}>
      <select data-pitch aria-label={`${t("sidechain")}: ${t("sidechain_pitch")}`} value={pitch ?? ""} onChange={(e) => onPick(e.target.value === "" ? null : Number(e.target.value))} className={`${PICK} col-span-2`}>
        <option value="">{t("sidechain_any")}</option>
        {used.length > 0 && <optgroup label={t("sidechain_used")}>{used.map(option)}</optgroup>}
        <optgroup label={t("sidechain_others")}>{moreRows(used, drums).map(option)}</optgroup>
      </select>
    </Line>
  )
}
