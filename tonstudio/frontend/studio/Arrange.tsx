import { useTranslation } from "react-i18next"
import { CockpitPanel } from "@/features/cockpit/CockpitPanel"
import type { Song, Track } from "../types"
import { AddTrack } from "./AddTrack"
import { EditNotice } from "./EditNotice"
import type { TimelineController, TimelinePlayer } from "./timeline/controller"
import { BAR_HEIGHT } from "./timeline/layout"
import { GhostTracks } from "./proposals/GhostTracks"
import { useNewTracks } from "./proposals/useGhosts"
import { StripLabels, StripToggle } from "./timeline/StripLabels"
import { Timeline } from "./timeline/Timeline"
import { ClipTempoStatus } from "./ClipTempoStatus"
import { TimelineTools } from "./timeline/TimelineTools"
import { TrackList } from "./TrackList"
import { useWide } from "./wide"

interface Props {
  song: Song
  controller: TimelineController
  /** Muss gleich bleiben, siehe `TrackList` */
  onSave: (track: Track) => void
  /** Wiedergabe für Abspielstrich, Springen und Loop */
  player?: TimelinePlayer | null
}

/**
 * Spurliste und Zeitachse in einer gemeinsamen Rollfläche. Mit einem `controller` je Song beginnt jeder im ganzen Überblick.
 * Auf kleinen Bildschirmen steht statt der Zeitachse ein Hinweis, die Spuren mit ihren Reglern bleiben.
 */
export function Arrange({ song, controller, onSave, player = null }: Props) {
  const { t } = useTranslation("tonstudio")
  const wide = useWide()
  const newTracks = useNewTracks()
  return (
    <><EditNotice /><ClipTempoStatus /><CockpitPanel
      eyebrow={t("tracks")} actions={wide && <><AddTrack /><StripToggle /><TimelineTools controller={controller} /></>} flush
      className="min-w-0 flex-1 [&>header>div:last-child]:shrink [&>header>div:last-child]:flex-wrap"
      bodyClassName={wide ? "grid grid-cols-[clamp(400px,36%,480px)_minmax(0,1fr)] overflow-y-auto overflow-x-hidden" : ""}
    >
      {!wide && <p role="note" className="border-b border-[rgb(var(--hh-s-rand,42_54_75))] px-3 py-2.5 text-sm text-[#c8f2ff]">{t("small_timeline")}</p>}
      <div className={wide ? "min-w-0 px-1" : "min-w-0 p-1"}>
        {wide && <StripLabels controller={controller} />}
        {/* Ohne Spuren stünde hier ein Satz, und die Zeilen der Vorschläge lägen nicht mehr neben der Zeitachse. */}
        {(song.tracks.length > 0 || !wide || newTracks.length === 0) && <TrackList song={song} onSave={onSave} />}
        {wide && <GhostTracks items={newTracks} first={song.tracks.length === 0} />}
        {wide && <div aria-hidden style={{ height: BAR_HEIGHT }} />}
      </div>
      {wide && <Timeline song={song} controller={controller} player={player} />}
    </CockpitPanel></>
  )
}
