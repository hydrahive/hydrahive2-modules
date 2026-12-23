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
import { useWide } from "./wide"

interface Props {
  song: Song
  /** Muss gleich bleiben, siehe `TrackList` */
  onSave: (track: Track) => void
  /** Wiedergabe für Abspielstrich, Springen und Loop */
  player?: TimelinePlayer | null
}

/**
 * Spurliste und Zeitachse in einer gemeinsamen Rollfläche. Mit einem `key` je Song beginnt jeder im ganzen Überblick.
 * Auf kleinen Bildschirmen steht statt der Zeitachse ein Hinweis, die Spuren mit ihren Reglern bleiben.
 */
export function Arrange({ song, onSave, player = null }: Props) {
  const { t } = useTranslation("tonstudio")
  const wide = useWide()
  const [controller] = useState(() => new TimelineController())
  return (
    <><EditNotice /><CockpitPanel
      eyebrow={t("tracks")} actions={wide && <><AddTrack /><TimelineTools controller={controller} /></>} flush
      className="min-w-0 flex-1 [&>header>div:last-child]:shrink [&>header>div:last-child]:flex-wrap"
      bodyClassName={wide ? "grid grid-cols-[clamp(400px,36%,480px)_minmax(0,1fr)] overflow-y-auto overflow-x-hidden" : ""}
    >
      {!wide && <p role="note" className="border-b border-[rgb(var(--hh-s-rand,42_54_75))] px-3 py-2.5 text-sm text-[#c8f2ff]">{t("small_timeline")}</p>}
      <div className={wide ? "min-w-0 px-1" : "min-w-0 p-1"}>
        {wide && <div aria-hidden className="sticky top-0 z-[2] bg-[rgb(var(--hh-s-box,23_32_48))]" style={{ height: HEAD_HEIGHT }} />}
        <TrackList song={song} onSave={onSave} />
        {wide && <div aria-hidden style={{ height: BAR_HEIGHT }} />}
      </div>
      {wide && <Timeline song={song} controller={controller} player={player} />}
    </CockpitPanel></>
  )
}
