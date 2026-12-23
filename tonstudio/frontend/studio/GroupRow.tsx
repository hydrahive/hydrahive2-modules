import { ChevronDown, ChevronRight, EllipsisVertical } from "lucide-react"
import { memo, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { toggleGroupMute, toggleGroupSolo } from "../edit/groups"
import type { TrackGroup } from "../types"
import { fold } from "./folds"
import { gripAction } from "./gripKeys"
import type { GroupAction } from "./groupActions"
import { InlineName } from "./InlineName"
import type { Place } from "./Menu"
import { groupItem } from "./rows"
import { below, DROP, MAX_NAME, off, toggle } from "./rowStyle"
import { useStudio } from "./store"
import { ROW_HEIGHT } from "./timeline/layout"

interface Props {
  group: TrackGroup
  color: string
  folded: boolean
  /** Namen ihrer Spuren */
  names: string
  count: number
  row: number
  /** Keine ihrer Spuren klingt */
  quiet: boolean
  naming: boolean
  dragged: boolean
  drop: "before" | "after" | null
  /** Die gezogene Spur käme in diese Gruppe */
  target: boolean
  onGrip: (e: PointerEvent, item: string) => void
  onMenu: (id: string, place: Place) => void
  onAction: (id: string, action: GroupAction, held?: boolean) => void
  onNaming: (id: string) => void
  /** `null`: abgebrochen */
  onName: (id: string, name: string | null) => void
}

const small = "shrink-0 rounded-[4px] p-0.5 text-[#9aa7bc] hover:bg-white/10 hover:text-[#e8eef8]"

/** Kopfzeile einer Gruppe: einklappen, stumm, solo, Name. So hoch wie eine Spur, damit die Zeitachse daneben passt. */
export const GroupRow = memo(function GroupRow(props: Props) {
  const { group, color, folded, names, count, row, quiet, naming, dragged, drop, target, onGrip, onMenu, onAction, onNaming, onName } = props
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const { id } = group
  const name = group.name || t("group_unnamed")
  const foldName = folded ? t("group_open_name", { name }) : t("group_fold_name", { name })

  function gripKeys(e: KeyboardEvent<HTMLElement>) {
    const { key, ctrlKey, metaKey, altKey, shiftKey, repeat } = e
    if ((key === "ArrowLeft" || key === "ArrowRight") && !ctrlKey && !metaKey && !altKey && !shiftKey) {
      e.preventDefault()
      return fold(id, key === "ArrowLeft")
    }
    const action = gripAction(e, "y", row)
    if (action === "rename") onNaming(id)
    // Entf allein nimmt nie Spuren mit
    else if (action === "delete") onAction(id, shiftKey ? "delete" : "release")
    else if (action === "double" || action === "ghost") onAction(id, action)
    else if (action === "back" || action === "on") onAction(id, action === "back" ? "up" : "down", repeat)
    else if (action === "ungroup") onAction(id, "release")
  }

  return (
    <li
      aria-label={t("group_label", { name })} data-item={groupItem(id)}
      style={{ "--row": `${ROW_HEIGHT}px`, boxShadow: drop ? DROP[drop] : undefined } as CSSProperties}
      className={`flex gap-2 rounded-[4px] border bg-[rgb(var(--hh-s-kopf,31_42_61))] py-1 pl-1 pr-2 lg:h-[var(--row)] lg:overflow-hidden ${target ? "border-[#69d7ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))]"} ${dragged ? "opacity-50" : ""}`}
      onContextMenu={(e) => {
        e.preventDefault()
        const byKeyboard = e.button !== 2 && !(e.nativeEvent as globalThis.PointerEvent).pointerType
        onMenu(id, byKeyboard ? below(e.currentTarget.querySelector("[data-grip]")!) : { x: e.clientX, y: e.clientY })
      }}
    >
      <button
        type="button" data-grip aria-label={t("group_grip", { name })} title={t("group_grip_hint")} aria-haspopup="menu"
        className="flex w-4 shrink-0 cursor-grab touch-none justify-center rounded-[4px] outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] active:cursor-grabbing"
        onPointerDown={(e) => onGrip(e, groupItem(id))} onClick={(e) => onMenu(id, below(e.currentTarget))} onKeyDown={gripKeys}
      >
        <span aria-hidden className={`h-full w-1.5 rounded-full ${quiet ? "opacity-30" : ""}`} style={{ backgroundColor: color }} />
      </button>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <div className="flex items-center gap-1.5">
          <button type="button" aria-expanded={!folded} aria-label={foldName} title={foldName} onClick={() => fold(id, !folded)} className={small}>
            {folded ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
          </button>
          <button type="button" aria-pressed={group.mute} aria-label={t("group_mute", { name })} title={t("group_mute", { name })}
            onClick={() => change("group_mute", (s) => toggleGroupMute(s, id))}
            className={`${toggle} ${group.mute ? "border-amber-300/60 bg-amber-300/20 text-amber-200" : off}`}>M</button>
          <button type="button" aria-pressed={group.solo} aria-label={t("group_solo", { name })} title={t("group_solo", { name })}
            onClick={() => change("group_solo", (s) => toggleGroupSolo(s, id))}
            className={`${toggle} ${group.solo ? "border-emerald-300/60 bg-emerald-300/20 text-emerald-200" : off}`}>S</button>
          {naming
            ? <InlineName value={group.name} label={t("group_name")} maxLength={MAX_NAME} className="h-6 flex-1" onDone={(next) => onName(id, next)} />
            : <p className={`min-w-0 flex-1 truncate text-sm font-black ${quiet ? "text-[#9aa7bc]" : "text-[#e8eef8]"}`} title={`${name} (${t("rename_hint")})`} onDoubleClick={() => onNaming(id)}>{name}</p>}
          <span className="shrink-0 text-[11px] text-[#9aa7bc]">{t("song_tracks", { count })}</span>
          <button type="button" aria-label={t("group_menu", { name })} title={t("group_menu", { name })} aria-haspopup="menu" onClick={(e) => onMenu(id, below(e.currentTarget))} className={small}>
            <EllipsisVertical size={16} aria-hidden />
          </button>
        </div>
        <p className="truncate pl-6 text-[11px] text-[#9aa7bc]" title={names}>{names}</p>
      </div>
    </li>
  )
})
