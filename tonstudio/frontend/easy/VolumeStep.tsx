import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { editSong } from "../studio/blockActions"
import { trackColor } from "../studio/facts"
import { faderDb, faderShare } from "../studio/mixer/faderModel"
import { setGain, toggleMute } from "../studio/trackEdits"
import type { Song } from "../types"
import { BUTTON, CHOSEN } from "./look"

/** Nur diese Spur ist zu hören, mit `null` wieder alle. */
const hearOnly = (song: Song, id: string | null): Song => (song.tracks.every((t) => t.solo === (t.id === id)) ? song
  : { ...song, tracks: song.tracks.map((t) => (t.solo === (t.id === id) ? t : { ...t, solo: t.id === id })) })

/** Schritt 3: ein Regler je Instrument */
export function VolumeStep({ song }: { song: Song }) {
  const { t } = useTranslation("tonstudio")
  // „Nur das hören“ ist zum Einstellen da. Bliebe es an, fehlten in der fertigen Datei alle anderen. Danach gilt wieder, was vorher auf Solo stand.
  const before = useRef<ReadonlySet<string> | null>(null)
  useEffect(() => () => {
    const solos = before.current
    if (solos) editSong("solo", (s) => (s.tracks.every((x) => x.solo === solos.has(x.id)) ? s : { ...s, tracks: s.tracks.map((x) => ({ ...x, solo: solos.has(x.id) })) }))
  }, [])
  const only = (id: string | null) => {
    before.current ??= new Set(song.tracks.filter((x) => x.solo).map((x) => x.id))
    editSong("solo", (s) => hearOnly(s, id))
  }
  return (
    <ul className="flex flex-col gap-3">
      {song.tracks.map((track, i) => {
        const name = track.name || t("track_unnamed"), percent = Math.round(faderShare(track.gain_db) * 100)
        return (
          <li key={track.id} data-volume={track.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-2 rounded-2xl bg-[rgb(var(--hh-s-box,23_32_48))] px-5 py-4 text-lg text-[#e8eef8] md:grid-cols-[11rem_1fr_4rem_auto_auto]">
            <span className="flex min-w-0 items-center gap-2.5"><span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: trackColor(track, i) }} /><span className="min-w-0 break-words">{name}</span></span>
            <input
              type="range" min={0} max={100} value={percent} aria-label={t("easy_volume_of", { name })} aria-valuetext={`${percent} %`} style={{ accentColor: trackColor(track, i) }}
              className="h-8 w-full cursor-pointer max-md:order-last max-md:col-span-3" onChange={(e) => editSong("gain", (s) => setGain(s, track.id, faderDb(Number(e.target.value) / 100)), `gain ${track.id}`)}
            />
            <output className="text-right tabular-nums max-md:hidden">{percent} %</output>
            <button type="button" aria-pressed={track.mute} className={track.mute ? CHOSEN : BUTTON} onClick={() => editSong("mute", (s) => toggleMute(s, track.id))}>{t("easy_mute")}</button>
            <button type="button" aria-pressed={track.solo} className={track.solo ? CHOSEN : BUTTON} onClick={() => only(track.solo ? null : track.id)}>{t("easy_only")}</button>
          </li>
        )
      })}
    </ul>
  )
}
