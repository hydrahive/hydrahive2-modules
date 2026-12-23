import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitPanel } from "@/features/cockpit/CockpitPanel"
import type { Song, Track } from "../types"
import { AddTrack } from "./AddTrack"
import { EditNotice } from "./EditNotice"
import { TimelineController, type TimelinePlayer } from "./timeline/controller"
import { BAR_HEIGHT, HEAD_HEIGHT } from "./timeline/layout"
import { Timeline } from "./timeline/Timeline"
import { TimelineTools } from "./timeline/TimelineTools"
import { TrackList } from "./TrackList"

interface Props {
  song: Song
  /** Muss gleich bleiben, siehe `TrackList` */
  onSave: (track: Track) => void
  /** Wiedergabe für Abspielstrich, Springen und Loop */
  player?: TimelinePlayer | null
}

/** Spurliste und Zeitachse in einer gemeinsamen Rollfläche. Mit `key={song.id}` beginnt jeder Song im ganzen Überblick. */
export function Arrange({ song, onSave, player = null }: Props) {
  const { t } = useTranslation("tonstudio")
  const [controller] = useState(() => new TimelineController())
  return (
    <><EditNotice /><CockpitPanel
      eyebrow={t("tracks")} actions={<><AddTrack /><TimelineTools controller={controller} /></>} flush className="min-w-0 flex-1 [&>header>div:last-child]:shrink [&>header>div:last-child]:flex-wrap"
      bodyClassName="overflow-x-hidden lg:grid lg:grid-cols-[clamp(400px,36%,480px)_minmax(0,1fr)] lg:overflow-y-auto"
    >
      <div className="min-w-0 px-1 max-lg:py-2">
        <div aria-hidden className="sticky top-0 z-[2] bg-[rgb(var(--hh-s-box,23_32_48))] max-lg:hidden" style={{ height: HEAD_HEIGHT }} />
        <TrackList song={song} onSave={onSave} />
        <div aria-hidden className="max-lg:hidden" style={{ height: BAR_HEIGHT }} />
      </div>
      <Timeline song={song} controller={controller} player={player} />
    </CockpitPanel></>
  )
}
