import { EllipsisVertical } from "lucide-react"
import { memo, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Song, Track } from "../types"
import { noteCount, trackColor } from "./facts"
import { refuseFrozen } from "./blockActions"
import { FrozenBadge } from "./FrozenBadge"
import { gripAction } from "./gripKeys"
import { InlineName } from "./InlineName"
import type { Place } from "./Menu"
import { byMenuKey } from "./menuKey"
import { below, DROP, MAX_NAME, off, toggle } from "./rowStyle"
import { Slider } from "./Slider"
import { useSoundLabel } from "./soundLabel"
import { useStudio } from "./store"
import { ROW_HEIGHT } from "./timeline/layout"
import type { TrackAction } from "./trackActions"
import { GAIN_MAX, GAIN_MIN, setGain, setPan, toggleMute, toggleSolo } from "./trackEdits"

interface Props {
  track: Track
  index: number
  /** Zeile in der Liste */
  row: number
  /** Farbe ihrer Gruppe */
  groupColor: string | null
  /** Mit Strg-Klick zum Gruppieren vorgemerkt */
  marked: boolean
  onMark: (id: string) => void
  patterns: Song["patterns"]
  /** Selbst nicht stumm, aber still: Etwas anderes steht auf Solo, oder die Gruppe ist stumm */
  quietBy: "solo" | "group" | null
  onSave: (track: Track) => void
  /** Klang-Auswahl für diese Spur öffnen */
  onSound: (id: string) => void
  /** Der Name wird gerade geändert */
  naming: boolean
  /** Der Inspektor zeigt diese Spur */
  chosen: boolean
  /** Wird gerade gezogen */
  dragged: boolean
  /** Hier käme die gezogene Spur hin */
  drop: "before" | "after" | null
  onChoose: (id: string) => void
  onGrip: (e: PointerEvent, id: string) => void
  onMenu: (id: string, place: Place) => void
  onAction: (id: string, action: TrackAction | "group" | "ungroup", held?: boolean) => void
  onNaming: (id: string) => void
  /** `null`: abgebrochen */
  onName: (id: string, name: string | null) => void
}

/** Gleiches Objekt bei jedem Zeichnen: Die Höhe schreibt `runMeters`, React darf sie nicht zurücksetzen. */
const METER: CSSProperties = { transform: "scaleY(0)" }

/** Eine Spur: Griff zum Sortieren, Name, Stumm, Solo, Instrument, Lautstärke und Panorama. Zeichnet nur neu, wenn sie sich selbst ändert. */
export const TrackRow = memo(function TrackRow(props: Props) {
  const { track, index, row, groupColor, marked, onMark, patterns, quietBy, naming, chosen, dragged, drop, onSave, onSound, onChoose, onGrip, onMenu, onAction, onNaming, onName } = props
  const { t, i18n } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const name = track.name || t("track_unnamed")
  const { id } = track
  const db = `${track.gain_db.toLocaleString(i18n.language, { maximumFractionDigits: 1, signDisplay: "exceptZero" })} dB`
  const gain = track.gain_db <= GAIN_MIN ? t("gain_off") : db
  const side = Math.round(Math.abs(track.pan) * 100)
  const pan = side === 0 ? t("pan_center") : track.pan < 0 ? t("pan_left", { value: side }) : t("pan_right", { value: side })
  const quiet = track.mute || quietBy !== null

  const { text: sound, missing } = useSoundLabel(track)
  const amount = () => {
    const count = track.kind === "audio" ? track.clips.length : noteCount(patterns, track)
    const shown = { count, replace: { count: count.toLocaleString(i18n.language) } }
    return track.kind === "audio" ? t("track_clips", shown) : t("track_notes", shown)
  }

  function gripKeys(e: KeyboardEvent<HTMLElement>) {
    const action = gripAction(e, "y", row)
    if (action === "rename") onNaming(id)
    else if (action) onAction(id, action === "back" ? "up" : action === "on" ? "down" : action, e.repeat)
  }

  return (
    <li
      aria-label={name} data-item={id} aria-current={chosen || undefined} style={{ "--row": `${ROW_HEIGHT}px`, boxShadow: drop ? DROP[drop] : undefined, borderLeftColor: groupColor ?? undefined } as CSSProperties}
      className={`flex gap-2 rounded-[4px] border ${chosen ? "border-[#69d7ff]/70" : "border-[rgb(var(--hh-s-rand,42_54_75))]"} bg-[rgb(var(--hh-s-innen,17_24_39))] py-1 pl-1 pr-2 min-[900px]:h-[var(--row)] min-[900px]:overflow-hidden ${dragged ? "opacity-50" : ""} ${groupColor ? "ml-3 border-l-[3px]" : ""} ${marked ? "outline outline-1 -outline-offset-1 outline-[#69d7ff]" : ""}`}
      // Knöpfe und Regler wirken, ohne die Wahl zu ändern. Griff, Name und freie Fläche wählen die Spur.
      onPointerDown={(e) => { if (!(e.target as Element).closest("input, button:not([data-grip])")) onChoose(id) }}
      onContextMenu={(e) => {
        e.preventDefault()
        // Menü-Taste: Es gibt keine Stelle, das Menü geht am Griff auf
        const byKey = byMenuKey(e)
        onMenu(id, byKey ? below(e.currentTarget.querySelector("[data-grip]")!) : { x: e.clientX, y: e.clientY })
      }}
    >
      <button
        type="button" data-grip aria-pressed={marked || undefined} aria-label={t("track_grip", { name })} title={t("track_grip_hint")} aria-haspopup="menu"
        className="flex w-4 shrink-0 cursor-grab touch-none justify-center rounded-[4px] outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] active:cursor-grabbing"
        onPointerDown={(e) => onGrip(e, id)} onClick={(e) => (e.ctrlKey || e.metaKey ? onMark(id) : onMenu(id, below(e.currentTarget)))} onKeyDown={gripKeys} onFocus={() => onChoose(id)}
      >
        <span aria-hidden className={`h-full w-1.5 rounded-full ${quiet ? "opacity-30" : ""}`} style={{ backgroundColor: trackColor(track, index) }} />
      </button>
      <span aria-hidden className="w-1 shrink-0 overflow-hidden rounded-full bg-[rgb(var(--hh-s-tief,13_20_32))]">
        <span data-meter={id} className="block h-full origin-bottom bg-emerald-300" style={METER} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* Auf kleinen Bildschirmen bekommen Name und Klang Platz, der Rest rückt in die nächste Zeile. */}
        <div className="flex items-center gap-1.5 max-[899px]:flex-wrap">
          <button type="button" aria-pressed={track.mute} aria-label={t("mute", { name })} title={t("mute", { name })}
            onClick={() => change("mute", (s) => toggleMute(s, id))}
            className={`${toggle} ${track.mute ? "border-amber-300/60 bg-amber-300/20 text-amber-200" : off}`}>M</button>
          <button type="button" aria-pressed={track.solo} aria-label={t("solo", { name })} title={t("solo", { name })}
            onClick={() => change("solo", (s) => toggleSolo(s, id))}
            className={`${toggle} ${track.solo ? "border-emerald-300/60 bg-emerald-300/20 text-emerald-200" : off}`}>S</button>
          {naming
            ? <InlineName value={track.name} label={t("track_name")} maxLength={MAX_NAME} className="h-6 flex-1" onDone={(next) => onName(id, next)} />
            : <p className={`min-w-0 flex-1 truncate text-sm font-bold max-[899px]:min-w-[60%] ${quiet ? "text-[#9aa7bc]" : "text-[#e8eef8]"}`} title={`${name} (${t("rename_hint")})`} onDoubleClick={() => onNaming(id)}>{name}</p>}
          {track.kind === "midi" && track.frozen && <FrozenBadge track={track} />}
          {quietBy && <span title={t(`quiet_${quietBy}`)} className="shrink-0 rounded-[4px] border border-dashed border-emerald-300/40 px-1.5 text-[11px] text-emerald-200">{t(`quiet_${quietBy}_short`)}</span>}
          <span className="shrink-0 text-[11px] text-[#9aa7bc]">{amount()}</span>
          {track.kind === "midi" && (
            <CockpitButton className="shrink-0 px-2 py-0.5 text-[11px]" onClick={() => onSave(track)} aria-label={t("midi_save_track", { name })} title={t("midi_save_track", { name })}>
              {t("midi_save")}
            </CockpitButton>
          )}
          <button
            type="button" aria-label={t("track_menu", { name })} title={t("track_menu", { name })} aria-haspopup="menu" onClick={(e) => onMenu(id, below(e.currentTarget))}
            className="shrink-0 rounded-[4px] p-0.5 text-[#9aa7bc] hover:bg-white/10 hover:text-[#e8eef8]"
          ><EllipsisVertical size={16} aria-hidden /></button>
        </div>
        <div className={`flex flex-wrap items-center justify-end gap-x-2 ${quiet ? "opacity-55" : ""}`}>
          {track.kind === "midi" ? (
            <button
              type="button" aria-label={t("sound_choose", { name, sound })} title={missing ? t("sound_missing_long") : sound} onClick={() => (track.frozen ? refuseFrozen(id) : onSound(id))}
              className={`min-w-0 flex-1 truncate rounded-[4px] border px-2 py-0.5 text-left text-xs max-[899px]:min-w-[60%] ${missing
                ? "border-rose-400/50 bg-rose-500/10 text-rose-200"
                : "border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] text-[#e8eef8] hover:border-[#69d7ff]/40"}`}
            >
              {missing && "⚠ "}{sound}
            </button>
          ) : <span className="min-w-0 flex-1 truncate text-xs text-[#9aa7bc]">{sound}</span>}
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
