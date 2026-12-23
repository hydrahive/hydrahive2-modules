import { memo, type CSSProperties } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Song, Track } from "../types"
import { noteCount, trackColor } from "./facts"
import { Slider } from "./Slider"
import { builtinLabel, findSound, gmLabel } from "./soundNames"
import { BUILTIN, isMissing, useSounds } from "./soundStore"
import { useStudio } from "./store"
import { ROW_HEIGHT } from "./timeline/layout"
import { GAIN_MAX, GAIN_MIN, setGain, setPan, toggleMute, toggleSolo } from "./trackEdits"

interface Props {
  track: Track
  index: number
  patterns: Song["patterns"]
  /** Selbst nicht stumm, aber eine andere Spur steht auf Solo */
  quietBySolo: boolean
  onSave: (track: Track) => void
  /** Klang-Auswahl für diese Spur öffnen */
  onSound: (id: string) => void
}

const toggle = "h-6 w-6 shrink-0 rounded-[4px] border text-xs font-black"
const off = "border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] text-[#9aa7bc] hover:text-[#e8eef8]"

/** Gleiches Objekt bei jedem Zeichnen: Die Höhe schreibt `runMeters`, React darf sie nicht zurücksetzen. */
const METER: CSSProperties = { transform: "scaleY(0)" }

/** Eine Spur: Name, Stumm, Solo, Instrument, Lautstärke und Panorama. Zeichnet nur neu, wenn sie sich selbst ändert. */
export const TrackRow = memo(function TrackRow({ track, index, patterns, quietBySolo, onSave, onSound }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const name = track.name || t("track_unnamed")
  const { id } = track
  const db = `${track.gain_db.toLocaleString(i18n.language, { maximumFractionDigits: 1, signDisplay: "exceptZero" })} dB`
  const gain = track.gain_db <= GAIN_MIN ? t("gain_off") : db
  const side = Math.round(Math.abs(track.pan) * 100)
  const pan = side === 0 ? t("pan_center") : track.pan < 0 ? t("pan_left", { value: side }) : t("pan_right", { value: side })
  const quiet = track.mute || quietBySolo

  const instrument = track.kind === "midi" ? track.instrument : null
  const presets = useSounds((s) => (instrument ? s.presets[instrument.soundfont] : undefined))
  const missing = useSounds((s) => instrument !== null && isMissing(s.banks, instrument.soundfont))
  const bankName = useSounds((s) => s.banks?.find((b) => b.id === instrument?.soundfont)?.name)

  const sound = () => {
    if (!instrument) return t("sound_audio")
    if (missing) return t("sound_missing")
    const { soundfont, program, drums } = instrument
    const found = findSound(presets, instrument)
    if (soundfont !== BUILTIN) return `${found?.name || t("sound_program", { program: program + 1 })} · ${bankName ?? t("bank_own")}`
    if (drums) return found ? `${t("sound_drums")}: ${builtinLabel(found, i18n.language)}` : t("sound_drums")
    return found ? builtinLabel(found, i18n.language) : gmLabel(program, i18n.language)
  }
  const amount = () => {
    const count = track.kind === "audio" ? track.clips.length : noteCount(patterns, track)
    const shown = { count, replace: { count: count.toLocaleString(i18n.language) } }
    return track.kind === "audio" ? t("track_clips", shown) : t("track_notes", shown)
  }

  return (
    <li aria-label={name} style={{ "--row": `${ROW_HEIGHT}px` } as CSSProperties} className="flex gap-2 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] px-2 py-1 lg:h-[var(--row)] lg:overflow-hidden">
      <span aria-hidden className={`w-1.5 shrink-0 rounded-full ${quiet ? "opacity-30" : ""}`} style={{ backgroundColor: trackColor(track, index) }} />
      <span aria-hidden className="w-1 shrink-0 overflow-hidden rounded-full bg-[rgb(var(--hh-s-tief,13_20_32))]">
        <span data-meter={id} className="block h-full origin-bottom bg-emerald-300" style={METER} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-1.5">
          <button type="button" aria-pressed={track.mute} aria-label={t("mute", { name })} title={t("mute", { name })}
            onClick={() => change("mute", (s) => toggleMute(s, id))}
            className={`${toggle} ${track.mute ? "border-amber-300/60 bg-amber-300/20 text-amber-200" : off}`}>M</button>
          <button type="button" aria-pressed={track.solo} aria-label={t("solo", { name })} title={t("solo", { name })}
            onClick={() => change("solo", (s) => toggleSolo(s, id))}
            className={`${toggle} ${track.solo ? "border-emerald-300/60 bg-emerald-300/20 text-emerald-200" : off}`}>S</button>
          <p className={`min-w-0 flex-1 truncate text-sm font-bold ${quiet ? "text-[#9aa7bc]" : "text-[#e8eef8]"}`} title={name}>{name}</p>
          {quietBySolo && <span title={t("quiet_solo")} className="shrink-0 rounded-[4px] border border-dashed border-emerald-300/40 px-1.5 text-[11px] text-emerald-200">{t("quiet_solo_short")}</span>}
          <span className="shrink-0 text-[11px] text-[#9aa7bc]">{amount()}</span>
          {track.kind === "midi" && (
            <CockpitButton className="shrink-0 px-2 py-0.5 text-[11px]" onClick={() => onSave(track)} aria-label={t("midi_save_track", { name })} title={t("midi_save_track", { name })}>
              {t("midi_save")}
            </CockpitButton>
          )}
        </div>
        <div className={`flex flex-wrap items-center justify-end gap-x-2 ${quiet ? "opacity-55" : ""}`}>
          {instrument ? (
            <button
              type="button" aria-label={t("sound_choose", { name, sound: sound() })} title={missing ? t("sound_missing_long") : sound()} onClick={() => onSound(id)}
              className={`min-w-0 flex-1 truncate rounded-[4px] border px-2 py-0.5 text-left text-xs ${missing
                ? "border-rose-400/50 bg-rose-500/10 text-rose-200"
                : "border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] text-[#e8eef8] hover:border-[#69d7ff]/40"}`}
            >
              {missing && "⚠ "}{sound()}
            </button>
          ) : <span className="min-w-0 flex-1 truncate text-xs text-[#9aa7bc]">{sound()}</span>}
          <Slider
            label={t("gain", { name })} value={track.gain_db} min={GAIN_MIN} max={GAIN_MAX} step={0.5} reset={0}
            spoken={track.gain_db <= GAIN_MIN ? t("quiet_gain") : gain} shown={gain} hint={t("gain_hint")} className="w-24"
            onChange={(v) => change("gain", (s) => setGain(s, id, v), `gain ${id}`)}
          />
          <Slider
            label={t("pan", { name })} value={track.pan} min={-1} max={1} step={0.05} reset={0}
            spoken={pan} shown={side === 0 ? t("pan_center") : `${track.pan < 0 ? "L" : "R"} ${side}`} hint={t("pan_hint")} className="w-14"
            onChange={(v) => change("pan", (s) => setPan(s, id, v), `pan ${id}`)}
          />
        </div>
      </div>
    </li>
  )
})
