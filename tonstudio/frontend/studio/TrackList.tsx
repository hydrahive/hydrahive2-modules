import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { audibleIds } from "../engine/strip"
import type { MidiTrack, Song, Track } from "../types"
import type { Place } from "./Menu"
import { trackColor } from "./facts"
import { fold, useFolds } from "./folds"
import { dropGroup, intoGroup, nameGroup, newGroup, outOfGroup, runGroup, type GroupAction } from "./groupActions"
import { GroupItems, GroupMenu } from "./GroupMenu"
import { GroupRow } from "./GroupRow"
import { runMeters } from "./meters"
import { usePlayer } from "./player"
import { focusItem, useReorder } from "./reorder"
import { groupItem, itemOf, rowsOf, targetAt } from "./rows"
import { SoundDialog } from "./SoundDialog"
import { useStudio } from "./store"
import { ROW_GAP } from "./timeline/layout"
import { dropTrack, nameTrack, runTrack, type TrackAction } from "./trackActions"
import { pickTrack } from "./slotView"
import { chosenTrack, useTrackChoice } from "./trackChoice"
import { TrackMenu } from "./TrackMenu"
import { TrackRow } from "./TrackRow"

const NONE: ReadonlySet<string> = new Set()
const rowAt = (list: HTMLElement | null, item: string) =>
  [...(list?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].findIndex((el) => el.dataset.item === item)

/** Spuren des Songs mit ihren Reglern. `onSave` muss gleich bleiben, sonst zeichnet jeder Regler-Zug alle Zeilen neu. */
export function TrackList({ song, onSave }: { song: Song; onSave: (track: Track) => void }) {
  const { t } = useTranslation("tonstudio")
  const audible = useMemo(() => audibleIds(song.tracks, song.groups), [song.tracks, song.groups])
  const list = useRef<HTMLUListElement>(null)
  const running = usePlayer((s) => s.state === "playing")
  useEffect(() => (running && list.current ? runMeters(list.current) : undefined), [running])
  /** Spur, deren Klang gerade gewählt wird */
  const [choosing, setChoosing] = useState<string | null>(null)
  const chosen = song.tracks.find((x): x is MidiTrack => x.id === choosing && x.kind === "midi")

  const chosenId = chosenTrack(song, useTrackChoice((s) => s.id))?.id

  const folds = useFolds((x) => x.ids)
  const rows = useMemo(() => rowsOf(song, folds), [song, folds])
  const drop = useCallback((item: string, gap: number, over: boolean) => {
    const group = useStudio.getState().song?.groups?.find((g) => groupItem(g.id) === item)
    if (group) dropGroup(group.id, gap)
    else dropTrack(item, gap, over)
  }, [])
  const { drag, start } = useReorder(list, "y", drop)
  /** Menü und Namensfeld gehören zu einer Zeile, siehe `itemOf` */
  const [menu, setMenu] = useState<{ item: string; place: Place } | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  /** Spuren, die der nächste Gruppen-Befehl zusammen meint */
  const [marked, setMarked] = useState<ReadonlySet<string>>(NONE)
  /** Zeile, die nach dem nächsten Zeichnen den Fokus bekommt */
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
    focusItem(list.current, typeof next === "number" ? next : rows.findIndex((r) => itemOf(r) === next))
  })

  const mark = useCallback((id: string) => setMarked((old) => {
    const next = new Set(old)
    if (!next.delete(id)) next.add(id)
    return next
  }), [])
  /** Alle vorgemerkten Spuren, wenn diese dazugehört, sonst nur sie */
  const chosenWith = useCallback((id: string): string[] => {
    const all = useStudio.getState().song?.tracks ?? []
    return marked.has(id) ? all.filter((x) => marked.has(x.id)).map((x) => x.id) : [id]
  }, [marked])
  const regroup = useCallback((id: string, to: { join: string } | "new" | "leave") => {
    const ids = chosenWith(id)
    const added = to === "new" ? newGroup(ids, t("group_new_name")) : undefined
    if (to === "leave") outOfGroup(ids)
    else if (to !== "new") intoGroup(ids, to.join)
    setMarked(NONE)
    if (added === undefined) return focusLater(id)
    focusNext.current = null
    setNaming(groupItem(added))          // gleich benennen
  }, [chosenWith, focusLater, t])

  const act = useCallback((id: string, action: TrackAction | "group" | "ungroup", held = false) => {
    if (action === "group" || action === "ungroup") return regroup(id, action === "group" ? "new" : "leave")
    const at = rowAt(list.current, id)
    focusLater(runTrack(action, id, held) ?? (action === "delete" ? at : id))
  }, [focusLater, regroup])
  const actGroup = useCallback((id: string, action: GroupAction, held = false) => {
    const at = rowAt(list.current, groupItem(id))
    const added = runGroup(action, id, held)
    focusLater(action === "delete" || action === "release" ? at : groupItem(added ?? id))
  }, [focusLater])
  const openMenu = useCallback((item: string, place: Place) => setMenu({ item, place }), [])
  const openGroupMenu = useCallback((id: string, place: Place) => setMenu({ item: groupItem(id), place }), [])
  const startGroupName = useCallback((id: string) => setNaming(groupItem(id)), [])
  const named = useCallback((item: string) => {
    setNaming(null)
    // Nach einem Klick daneben gehört der Fokus dem Angeklickten
    if (document.activeElement === document.body || list.current?.contains(document.activeElement)) focusLater(item)
  }, [focusLater])
  const rename = useCallback((id: string, name: string | null) => {
    if (name !== null) nameTrack(id, name)
    named(id)
  }, [named])
  const renameGroup = useCallback((id: string, name: string | null) => {
    if (name !== null) nameGroup(id, name)
    named(groupItem(id))
  }, [named])

  if (song.tracks.length === 0) return <p className="p-2 text-sm text-[#9aa7bc]">{t("tracks_empty")}</p>
  const open = rows.find((r) => itemOf(r) === menu?.item)
  const into = drag && song.tracks.some((x) => x.id === drag.id) ? targetAt(rows, drag.gap, drag.over, song.tracks.length).group : undefined
  const dropAt = (row: number): "before" | "after" | null => {
    if (drag?.gap === row + 1 && (drag.over || row === rows.length - 1)) return "after"
    return drag?.gap === row && !drag.over ? "before" : null
  }
  const colors = new Map<string, string>()
  for (const r of rows) if (r.kind === "group") colors.set(r.group.id, r.group.color ?? trackColor(r.tracks[0], r.index))
  const muted = new Set(song.groups?.filter((g) => g.mute).map((g) => g.id))
  const closeMenu = () => {
    if (menu) focusLater(menu.item)
    setMenu(null)
  }
  const startName = () => {
    focusNext.current = null
    if (menu) setNaming(menu.item)
  }
  return (
    <><ul ref={list} aria-label={t("tracks")} className="flex flex-col" style={{ gap: ROW_GAP }}>
      {rows.map((r, i) => (r.kind === "group" ? (
        <GroupRow
          key={itemOf(r)} group={r.group} color={colors.get(r.group.id)!} folded={r.folded} count={r.tracks.length} row={i}
          names={r.tracks.map((x) => x.name || t("track_unnamed")).join(", ")} quiet={!r.tracks.some((x) => audible.has(x.id))}
          naming={naming === itemOf(r)} dragged={drag?.id === itemOf(r)} drop={dropAt(i)} target={into === r.group.id}
          onGrip={start} onMenu={openGroupMenu} onAction={actGroup} onNaming={startGroupName} onName={renameGroup}
        />
      ) : (
        <TrackRow
          key={r.track.id} track={r.track} index={r.index} row={i} groupColor={colors.get(r.track.group ?? "") ?? null}
          patterns={song.patterns} naming={naming === r.track.id} chosen={chosenId === r.track.id} dragged={drag?.id === r.track.id} drop={dropAt(i)}
          quietBy={r.track.mute || audible.has(r.track.id) ? null : muted.has(r.track.group ?? "") ? "group" : "solo"}
          marked={marked.has(r.track.id)} onMark={mark} onSave={onSave} onSound={setChoosing}
          onChoose={pickTrack} onGrip={start} onMenu={openMenu} onAction={act} onNaming={setNaming} onName={rename}
        />
      )))}
    </ul>
    {menu && open?.kind === "track" && (
      <TrackMenu
        track={open.track} index={open.index} count={song.tracks.length} place={menu.place} onClose={closeMenu} onRename={startName}
        onAction={(action) => act(menu.item, action)}
      >
        <GroupItems
          track={open.track} groups={song.groups ?? []} count={chosenWith(menu.item).length}
          onNew={() => regroup(menu.item, "new")} onJoin={(join) => regroup(menu.item, { join })} onLeave={() => regroup(menu.item, "leave")}
        />
      </TrackMenu>
    )}
    {menu && open?.kind === "group" && (
      <GroupMenu
        group={open.group} folded={open.folded} first={open.index === 0} last={open.index + open.tracks.length === song.tracks.length}
        place={menu.place} onClose={closeMenu} onRename={startName} onFold={() => fold(open.group.id, !open.folded)}
        onAction={(action) => actGroup(open.group.id, action)}
      />
    )}
    {chosen && <SoundDialog track={chosen} onClose={() => setChoosing(null)} />}</>
  )
}
