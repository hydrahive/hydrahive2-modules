import { Play, Square } from "lucide-react"
import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { displayName } from "../libraryView"
import { MAX_SAMPLE_MB, findSample, useSamples } from "../studio/beat/sampleStore"
import { trackColor } from "../studio/facts"
import { failureText } from "../studio/failure"
import { setLoopFile } from "../studio/launch/loopActions"
import { startPad, startScene } from "../studio/launchpad"
import { setOnlyPads, useLaunchpad, useLive } from "../studio/live"
import type { SlotName, Song, Track } from "../types"
import { stillHere } from "./easyStore"
import { ALERT, BUTTON } from "./look"
import { hitPad, padLook } from "./padMoves"
import { PAD_ROWS } from "./padSong"

const MAX_TRACKS = 8

/** Launchpad für den Anfang: je Instrument eine Spalte mit drei Stücken */
export function PadsPage({ song, projectId }: { song: Song; projectId: string }) {
  const { t, i18n } = useTranslation("tonstudio")
  const live = useLive((s) => s.tracks)
  const { items, busy, failed, load, upload } = useSamples()
  const input = useRef<HTMLInputElement>(null), spot = useRef<{ trackId: string; slot: SlotName } | null>(null)
  useEffect(() => void load(projectId), [load, projectId])
  // Hier schweigt, was nicht angeklickt ist. Im Profi-Studio gilt danach wieder, was dort eingestellt war.
  useEffect(() => { const { onlyPads } = useLaunchpad.getState(); setOnlyPads(true); return () => setOnlyPads(onlyPads) }, [])
  const tracks = song.tracks.slice(0, MAX_TRACKS)

  function pad(track: Track, index: number, slot: SlotName) {
    const color = trackColor(track, index), content = track.slots?.[slot]
    if (content === undefined) {
      return track.kind === "midi" ? <span key={slot} /> : (
        <button key={slot} type="button" data-file={slot} disabled={busy} onClick={() => { spot.current = { trackId: track.id, slot }; input.current?.click() }} className={`${BUTTON} min-h-24 border-2 border-dashed bg-transparent max-sm:min-h-16 max-sm:px-1`} style={{ borderColor: color }}>
          <b className="block">{busy ? t("uploading") : t("easy_add_file")}</b><span className="text-sm">{t("easy_add_file_text")}</span>
        </button>
      )
    }
    const item = track.kind === "audio" ? findSample(items, track.slots![slot]!.source_rel) : undefined
    const name = track.kind === "midi" ? song.patterns[track.slots![slot]!]?.name || slot : item ? displayName(item, (date) => t("song_from", { date })) : t("loop_file")
    const look = padLook(live[track.id], slot), on = look === "plays" || look === "ends"
    return (
      <button
        key={slot} type="button" data-pad={`${track.id} ${slot}`} data-look={look} aria-pressed={on} onClick={() => hitPad(track.id, slot)}
        className={`flex min-h-24 min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-xl border-2 px-2 outline-none focus-visible:ring-2 focus-visible:ring-white max-sm:min-h-16 max-sm:px-1 ${on ? "text-[#08111c]" : "text-[#e8eef8] hover:brightness-125"} ${look === "waits" || look === "ends" ? "motion-safe:animate-pulse" : ""}`}
        style={{ background: on ? color : `color-mix(in srgb, ${color} 22%, rgb(var(--hh-s-tief, 14 20 31)))`, borderColor: on ? "white" : `color-mix(in srgb, ${color} 60%, transparent)` }}
      >
        <b className="line-clamp-2 max-w-full hyphens-auto break-words text-center text-lg leading-tight max-sm:text-sm">{name}</b>
        <span className="text-sm">{look === "plays" ? <><Square size={11} aria-hidden fill="currentColor" className="mr-1.5 inline" />{t("easy_pad_stop")}</> : look === "ends" ? t("easy_pad_ends") : look === "waits" ? t("easy_pad_waits") : <><Play size={11} aria-hidden fill="currentColor" className="mr-1.5 inline" />{t("easy_pad_start")}</>}</span>
      </button>
    )
  }
  return (
    <>
      <input
        ref={input} type="file" hidden data-upload accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,.opus"
        onChange={(e) => {
          const file = e.target.files?.[0], place = spot.current
          e.target.value = ""
          const here = stillHere()
          if (file && place) void upload(file, (item) => { setLoopFile(place, item); if (here()) startPad(place.trackId, place.slot) })
        }}
      />
      {failed && <p role="alert" className={ALERT}>{t("sample_failed", { name: failed.name, reason: failed.error === null ? t("sample_too_big", { limit: MAX_SAMPLE_MB }) : failureText(failed.error, i18n.language, t("offline")) })}</p>}
      <div className="grid auto-cols-fr grid-flow-col grid-rows-[auto_repeat(3,auto)] gap-3 max-sm:auto-cols-auto max-sm:grid-flow-row max-sm:grid-cols-[5.5rem_repeat(3,minmax(0,1fr))] max-sm:grid-rows-none max-sm:gap-2">
        {tracks.map((track, i) => (
          <div key={track.id} className="contents">
            <span className="flex min-w-0 items-center gap-2 text-lg font-bold text-[#e8eef8] sm:justify-center max-sm:text-sm"><span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-full max-sm:hidden" style={{ background: trackColor(track, i) }} /><span className="min-w-0 truncate max-sm:whitespace-normal max-sm:break-words">{track.name || t("track_unnamed")}</span></span>
            {PAD_ROWS.map((slot) => pad(track, i, slot))}
          </div>
        ))}
        <div className="contents">
          <span className="flex items-center text-lg font-bold text-[#e8eef8] sm:justify-center max-sm:text-sm">{t("easy_row")}</span>
          {PAD_ROWS.map((slot, i) => <button key={slot} type="button" data-row={slot} aria-label={t("easy_row_start", { n: i + 1 })} className={`${BUTTON} min-h-24 max-sm:min-h-14 max-sm:px-1`} onClick={() => startScene(slot)}><Play size={11} aria-hidden fill="currentColor" className="mr-1.5 inline" />{t("easy_row_go")}</button>)}
        </div>
      </div>
    </>
  )
}
