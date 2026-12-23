import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { audibleIds } from "../engine/strip"
import type { MidiTrack, Song, Track } from "../types"
import type { Place } from "./Menu"
import { runMeters } from "./meters"
import { usePlayer } from "./player"
import { focusItem, useReorder } from "./reorder"
import { SoundDialog } from "./SoundDialog"
import { ROW_GAP } from "./timeline/layout"
import { dropTrack, nameTrack, runTrack, type TrackAction } from "./trackActions"
import { chosenTrack, chooseTrack, useTrackChoice } from "./trackChoice"
import { TrackMenu } from "./TrackMenu"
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

  const chosenId = chosenTrack(song, useTrackChoice((s) => s.id))?.id

  const { drag, start } = useReorder(list, "y", dropTrack)
  const [menu, setMenu] = useState<{ id: string; place: Place } | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  /** Spur, die nach dem nächsten Zeichnen den Fokus bekommt */
  const focusNext = useRef<string | number | null>(null)
  const [, redraw] = useState(0)
  const focusLater = useCallback((what: string | number) => {
    focusNext.current = what
    redraw((n) => n + 1)          // auch wenn sich am Song nichts ändert
  }, [])
  useLayoutEffect(() => {
    const next = focusNext.current
    if (next === null) return
    focusNext.current = null
    focusItem(list.current, typeof next === "number" ? next : song.tracks.findIndex((x) => x.id === next))
  })

  const act = useCallback((id: string, action: TrackAction, held = false) => {
    const at = [...(list.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].findIndex((el) => el.dataset.item === id)
    focusLater(runTrack(action, id, held) ?? (action === "delete" ? at : id))
    setMenu(null)
  }, [focusLater])
  const openMenu = useCallback((id: string, place: Place) => setMenu({ id, place }), [])
  const rename = useCallback((id: string, name: string | null) => {
    if (name !== null) nameTrack(id, name)
    setNaming(null)
    // Nach einem Klick daneben gehört der Fokus dem Angeklickten
    if (document.activeElement === document.body || list.current?.contains(document.activeElement)) focusLater(id)
  }, [focusLater])

  const open = song.tracks.findIndex((x) => x.id === menu?.id)
  if (song.tracks.length === 0) return <p className="p-2 text-sm text-[#9aa7bc]">{t("tracks_empty")}</p>
  return (
    <><ul ref={list} aria-label={t("tracks")} className="flex flex-col" style={{ gap: ROW_GAP }}>
      {song.tracks.map((track, i) => (
        <TrackRow
          key={track.id} track={track} index={i} patterns={song.patterns} naming={naming === track.id} chosen={chosenId === track.id} dragged={drag?.id === track.id}
          drop={drag?.gap === i ? "before" : drag?.gap === i + 1 && i === song.tracks.length - 1 ? "after" : null}
          quietBySolo={!track.mute && !audible.has(track.id)} onSave={onSave} onSound={setChoosing}
          onChoose={chooseTrack} onGrip={start} onMenu={openMenu} onAction={act} onNaming={setNaming} onName={rename}
        />
      ))}
    </ul>
    {menu && open >= 0 && (
      <TrackMenu
        track={song.tracks[open]} index={open} count={song.tracks.length} place={menu.place}
        onClose={() => { focusLater(menu.id); setMenu(null) }}
        onRename={() => { focusNext.current = null; setNaming(menu.id) }}
        onAction={(action) => act(menu.id, action)}
      />
    )}
    {chosen && <SoundDialog track={chosen} onClose={() => setChoosing(null)} />}</>
  )
}
