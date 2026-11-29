import { ChevronLeft, ChevronRight, Plus, PanelLeft } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AdminAction } from "@/features/cockpit/admin/ui"
import { headTitle, isoWeek } from "./format"
import type { ViewMode } from "./types"

interface Props {
  mode: ViewMode
  anchor: Date
  narrow: boolean
  onMode: (m: ViewMode) => void
  onShift: (dir: 1 | -1) => void
  onToday: () => void
  onNew: () => void
  onToggleSide: () => void
}

const MODES: ViewMode[] = ["month", "week", "day", "list"]

export function CalendarToolbar({ mode, anchor, narrow, onMode, onShift, onToday, onNew, onToggleSide }: Props) {
  const { t, i18n } = useTranslation("familie")
  const labels: Record<ViewMode, [string, string]> = {
    month: [t("prevMonth"), t("nextMonth")], week: [t("prevWeek"), t("nextWeek")],
    day: [t("prevDay"), t("nextDay")], list: [t("prevList"), t("nextList")],
  }
  const [prev, next] = labels[mode]
  const arrow = "grid h-9 w-9 place-items-center rounded-[4px] border border-s-rand bg-s-innen text-[#d4deeb] hover:border-s-rand-hover hover:bg-s-hebung focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45"
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-s-rand bg-s-kopf px-3 py-2.5">
      <button type="button" onClick={onToggleSide} className={`${arrow} lg:hidden`} aria-label={t("side.calendars")}>
        <PanelLeft size={16} />
      </button>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => onShift(-1)} className={arrow} aria-label={prev} title={prev}><ChevronLeft size={18} /></button>
        <button type="button" onClick={() => onShift(1)} className={arrow} aria-label={next} title={next}><ChevronRight size={18} /></button>
        <AdminAction onClick={onToday} className="h-9 px-3.5 text-sm">{t("today")}</AdminAction>
      </div>
      <h2 className="min-w-0 flex-1 truncate text-lg font-black capitalize tracking-tight text-[#e8eef8] sm:text-xl">
        {headTitle(mode, anchor, i18n.language)}
        {mode === "week" && <span className="ml-2 text-xs font-bold normal-case text-[#9aa7bc]">{t("weekShort", { n: isoWeek(anchor) })}</span>}
      </h2>
      <div role="group" aria-label={t("viewLabel")} className="flex overflow-hidden rounded-[4px] border border-s-rand bg-s-innen">
        {MODES.filter((m) => !(narrow && m === "month")).map((m) => (
          <button
            key={m} type="button" onClick={() => onMode(m)} aria-pressed={mode === m}
            className={`px-3 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]/45 ${
              mode === m ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:bg-s-hebung hover:text-[#e8eef8]"}`}
          >
            {t(`view.${m}`)}
          </button>
        ))}
      </div>
      <AdminAction tone="primary" onClick={onNew} className="h-9 gap-1.5 px-4 text-sm">
        <Plus size={16} />{t("newEvent")}
      </AdminAction>
    </div>
  )
}
