import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import type { Track } from "../types"
import { TRACK_COLORS } from "./facts"
import { Menu, MenuColor, MenuItem, MenuLine, MenuTitle, type Place } from "./Menu"
import { colorTrack, freezeOrThaw, TRACK_ACTIONS, type TrackAction } from "./trackActions"

interface Props {
  track: Track
  index: number
  count: number
  place: Place
  onClose: () => void
  onRename: () => void
  onAction: (action: TrackAction) => void
  /** Befehle zum Gruppieren */
  children?: ReactNode
}

/** Menü einer Spur: Name, Farbe, Platz, Kopien und Löschen */
export function TrackMenu({ track, index, count, place, onClose, onRename, onAction, children }: Props) {
  const { t } = useTranslation("tonstudio")
  const blocked = (action: TrackAction) => (track.group === undefined && ((action === "up" && index === 0) || (action === "down" && index === count - 1)))
    // Eine Audiospur hat keine Patterns, die sich zwei Spuren teilen könnten
    || (action === "ghost" && track.kind === "audio")
  return (
    <Menu place={place} label={t("track_menu", { name: track.name || t("track_unnamed") })} onClose={onClose}>
      <MenuItem shortcut="F2" onPick={onRename}>{t("track_rename")}</MenuItem>
      <MenuTitle>{t("track_color")}</MenuTitle>
      <div role="group" aria-label={t("track_color")} className="flex gap-1.5 px-3 py-1">
        <MenuColor color={null} name={t("color_auto")} checked={track.color === null} onPick={() => colorTrack(track.id, null)} />
        {TRACK_COLORS.map((color, i) => (
          <MenuColor key={color} color={color} name={t("color_number", { number: i + 1 })} checked={track.color?.toLowerCase() === color} onPick={() => colorTrack(track.id, color)} />
        ))}
      </div>
      {children}
      <MenuLine />
      {track.kind === "midi" && <MenuItem onPick={() => freezeOrThaw(track.id)}>{track.frozen ? t("track_thaw") : t("track_freeze")}</MenuItem>}
      {TRACK_ACTIONS.map((action) => (
        <MenuItem key={action} disabled={blocked(action)} danger={action === "delete"} shortcut={t(`track_key_${action}`)} onPick={() => onAction(action)}>
          {t(`track_${action}`)}
        </MenuItem>
      ))}
    </Menu>
  )
}
