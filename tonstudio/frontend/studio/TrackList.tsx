import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { audibleIds } from "../engine/strip"
import type { MidiTrack, Song, Track } from "../types"
import { runMeters } from "./meters"
import { usePlayer } from "./player"
import { SoundDialog } from "./SoundDialog"
import { ROW_GAP } from "./timeline/layout"
import { TrackRow } from "./TrackRow"

/** Spuren des Songs mit ihren Reglern. `onSave` muss gleich bleiben, sonst zeichnet jeder Regler-Zug alle Zeilen neu. */
export function TrackList({ song, onSave }: { song: Song; onSave: (track: Track) => void }) {
  const { t } = useTranslation("tonstudio")
  const audible = useMemo(() => audibleIds(song.tracks), [song.tracks])
  const list = useRef<HTMLUListElement>(null)
  const running = usePlayer((s) => s.state === "playing")
  useEffect(() => (running && list.current ? runMeters(list.current) : undefined), [running])
  /** Spur, deren Klang gerade gewählt wird */
  const [choosing, setChoosing] = useState<string | null>(null)
  const chosen = song.tracks.find((x): x is MidiTrack => x.id === choosing && x.kind === "midi")
  if (song.tracks.length === 0) return <p className="text-sm text-[#9aa7bc]">{t("tracks_empty")}</p>
  return (
    <><ul ref={list} className="flex flex-col" style={{ gap: ROW_GAP }}>
      {song.tracks.map((track, i) => (
        <TrackRow
          key={track.id} track={track} index={i} patterns={song.patterns}
          quietBySolo={!track.mute && !audible.has(track.id)} onSave={onSave} onSound={setChoosing}
        />
      ))}
    </ul>
    {chosen && <SoundDialog track={chosen} onClose={() => setChoosing(null)} />}</>
  )
}
