import { useTranslation } from "react-i18next"
import type { Track, TrackGroup } from "../types"
import { TRACK_COLORS } from "./facts"
import { colorGroup, GROUP_ACTIONS, type GroupAction } from "./groupActions"
import { Menu, MenuColor, MenuItem, MenuLine, MenuTitle, type Place } from "./Menu"

interface Props {
  group: TrackGroup
  first: boolean
  last: boolean
  folded: boolean
  place: Place
  onClose: () => void
  onRename: () => void
  onFold: () => void
  onAction: (action: GroupAction) => void
}

/** Menü einer Gruppe */
export function GroupMenu({ group, first, last, folded, place, onClose, onRename, onFold, onAction }: Props) {
  const { t } = useTranslation("tonstudio")
  const blocked = (action: GroupAction) => (action === "up" && first) || (action === "down" && last)
  return (
    <Menu place={place} label={t("group_menu", { name: group.name || t("group_unnamed") })} onClose={onClose}>
      <MenuItem shortcut="F2" onPick={onRename}>{t("track_rename")}</MenuItem>
      <MenuItem shortcut={folded ? "→" : "←"} onPick={onFold}>{folded ? t("group_open") : t("group_fold")}</MenuItem>
      <MenuTitle>{t("track_color")}</MenuTitle>
      <div role="group" aria-label={t("track_color")} className="flex gap-1.5 px-3 py-1">
        <MenuColor color={null} name={t("color_auto")} checked={group.color === null} onPick={() => colorGroup(group.id, null)} />
        {TRACK_COLORS.map((color, i) => (
          <MenuColor key={color} color={color} name={t("color_number", { number: i + 1 })} checked={group.color?.toLowerCase() === color} onPick={() => colorGroup(group.id, color)} />
        ))}
      </div>
      <MenuLine />
      {GROUP_ACTIONS.map((action) => (
        <MenuItem key={action} disabled={blocked(action)} danger={action === "delete"} shortcut={t(`group_key_${action}`)} onPick={() => onAction(action)}>
          {t(`group_${action}`)}
        </MenuItem>
      ))}
    </Menu>
  )
}

interface ItemsProps {
  track: Track
  groups: readonly TrackGroup[]
  /** So viele Spuren betrifft der Befehl. */
  count: number
  onNew: () => void
  onJoin: (id: string) => void
  onLeave: () => void
}

/** Teil des Spur-Menüs: neue Gruppe, hinein, heraus */
export function GroupItems({ track, groups, count, onNew, onJoin, onLeave }: ItemsProps) {
  const { t } = useTranslation("tonstudio")
  return (
    <><MenuTitle>{t("group_title", { count })}</MenuTitle>
      <MenuItem shortcut="G" onPick={onNew}>{t("group_new")}</MenuItem>
      {groups.filter((g) => g.id !== track.group || count > 1).map((g) => (
        <MenuItem key={g.id} onPick={() => onJoin(g.id)}>{t("group_join", { name: g.name || t("group_unnamed") })}</MenuItem>
      ))}
      {track.group !== undefined && <MenuItem shortcut={t("group_key_leave")} onPick={onLeave}>{t("group_leave")}</MenuItem>}</>
  )
}
