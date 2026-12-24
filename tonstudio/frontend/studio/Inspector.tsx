import { PanelRightClose, PanelRightOpen } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { chosenClips } from "../edit/clips"
import { partsInfo } from "../edit/inspect"
import type { Song } from "../types"
import { BlockInspector } from "./BlockInspector"
import { ClipInspector } from "./ClipInspector"
import { recall, remember } from "./memory"
import { useSelection } from "./selection"
import { chosenTrack, useTrackChoice } from "./trackChoice"
import { TrackInspector } from "./TrackInspector"

/** Ab dieser Fensterbreite steht der Inspektor von sich aus offen. Schmaler bliebe zu wenig Zeitachse. */
const ROOMY_PX = 1280

function openAtStart(): boolean {
  const last = recall("inspector")
  return last ? last === "open" : window.innerWidth >= ROOMY_PX
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 border-t border-[rgb(var(--hh-s-rand,42_54_75))] px-3 py-2.5">
      <h3 className="truncate text-xs font-black text-[#e8eef8]" title={title}>{title}</h3>
      {children}
    </section>
  )
}

/** Rechte Spalte: Werte der gewählten Spur und der ausgewählten Blöcke. */
export function Inspector({ song }: { song: Song }) {
  const { t } = useTranslation("tonstudio")
  const [open, setOpen] = useState(openAtStart)
  const track = chosenTrack(song, useTrackChoice((s) => s.id))
  const ids = useSelection((s) => s.ids)
  const info = useMemo(() => (open ? partsInfo(song, ids) : null), [open, song, ids])
  const clips = useMemo(() => (open ? chosenClips(song, ids) : []), [open, song, ids])
  const toggle = () => {
    remember("inspector", open ? "closed" : "open")
    setOpen(!open)
  }
  const Icon = open ? PanelRightClose : PanelRightOpen
  return (
    <aside
      aria-label={t("inspector")}
      className={`flex shrink-0 flex-col overflow-hidden rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,23_32_48))] ${open ? "w-[272px]" : "w-9"}`}
    >
      <button
        type="button" aria-expanded={open} aria-label={t("inspector")} title={open ? t("inspector_close") : t("inspector_open")} onClick={toggle}
        className={`flex items-center gap-2 bg-[rgb(var(--hh-s-kopf,31_42_61))] text-xs font-black text-[#e8eef8] outline-none hover:text-[#69d7ff] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] ${open ? "shrink-0 justify-between px-3 py-2.5" : "flex-1 flex-col py-3"}`}
      >
        {!open && <Icon size={16} aria-hidden />}
        <span className={open ? "" : "[writing-mode:vertical-rl]"}>{t("inspector")}</span>
        {open && <Icon size={16} aria-hidden />}
      </button>
      {open && (
        <div className="min-h-0 flex-1 overflow-y-auto pb-10">
          {track
            ? <Group title={t("inspector_track", { name: track.name || t("track_unnamed") })}><TrackInspector key={track.id} track={track} index={song.tracks.indexOf(track)} /></Group>
            : <p className="px-3 py-3 text-xs text-[#9aa7bc]">{t("tracks_empty")}</p>}
          {clips.length > 0 && <Group title={t("inspector_clips", { count: clips.length })}><ClipInspector key={clips.map((c) => c.id).join()} clips={clips} song={song} /></Group>}
          {(info || clips.length === 0) && <Group title={info ? t("inspector_blocks", { count: info.count }) : t("blocks")}>
            {info ? <BlockInspector key={info.ids.join()} info={info} map={song.signature_map} /> : <p className="text-xs text-[#9aa7bc]">{t("inspector_no_block")}</p>}
          </Group>}
        </div>
      )}
    </aside>
  )
}
