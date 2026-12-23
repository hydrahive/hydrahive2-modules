import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Song, Track } from "../types"
import { gmName, noteCount, trackColor } from "./facts"

/** Spuren des Songs. Stumm, Solo, Lautstärke und Instrument-Auswahl kommen mit der Wiedergabe. */
export function TrackList({ song, onSave }: { song: Song; onSave: (track: Track) => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const sound = (track: Track) => {
    if (track.kind === "audio") return t("sound_audio")
    if (track.instrument.drums) return t("sound_drums")
    return gmName(track) ?? t("sound_own", { program: track.instrument.program + 1 })
  }
  const amount = (track: Track) => {
    const count = track.kind === "audio" ? track.clips.length : noteCount(song, track)
    const shown = { count, replace: { count: count.toLocaleString(i18n.language) } }
    return track.kind === "audio" ? t("track_clips", shown) : t("track_notes", shown)
  }
  if (song.tracks.length === 0) return <p className="text-sm text-[#9aa7bc]">{t("tracks_empty")}</p>
  return (
    <ul className="flex flex-col gap-1">
      {song.tracks.map((track, i) => {
        const name = track.name || t("track_unnamed")
        return (
          <li key={track.id} className="flex items-center gap-2 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] px-2 py-1.5">
            <span aria-hidden className="h-8 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: trackColor(track, i) }} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-[#e8eef8]" title={name}>{name}</p>
              <p className="truncate text-xs text-[#9aa7bc]">{sound(track)} · {amount(track)}</p>
            </div>
            {track.kind === "midi" && (
              <CockpitButton className="px-2 py-1" onClick={() => onSave(track)} aria-label={t("midi_save_track", { name })} title={t("midi_save_track", { name })}>
                {t("midi_save")}
              </CockpitButton>
            )}
          </li>
        )
      })}
    </ul>
  )
}
