import { CalendarRange, Repeat } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AdminDialog } from "@/features/cockpit/admin/ui"

interface Props {
  mode: "edit" | "delete"
  busy?: boolean
  /** „Nur dieser Termin“ geht nicht, weil Felder der ganzen Serie geändert wurden. */
  onlyDisabled?: boolean
  /** Zeit oder Wiederholung geändert: Ausnahmen der Serie gehen beim Speichern verloren – vorher sagen. */
  dropsExceptions?: boolean
  onOnly: () => void
  onAll: () => void
  onClose: () => void
}

/** Rückfrage bei Serien: „Nur dieser Termin“ oder „Ganze Serie“. */
export function SeriesChoiceDialog({ mode, busy = false, onlyDisabled = false, dropsExceptions = false, onOnly, onAll, onClose }: Props) {
  const { t } = useTranslation("familie")
  const del = mode === "delete"
  const option = "flex w-full items-start gap-3 rounded-[4px] border border-s-rand bg-s-innen p-3 text-left transition-colors hover:border-[#69d7ff]/50 hover:bg-s-hebung focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 disabled:opacity-50"
  return (
    <AdminDialog
      title={del ? t("series.deleteTitle") : t("series.editTitle")} icon={<Repeat size={16} />} eyebrow={t("familie")}
      onClose={busy ? undefined : onClose} closeLabel={t("dialog.close")} maxWidthClass="max-w-md"
    >
      <p className="mb-3 text-sm leading-relaxed text-[#d4deeb]">{del ? t("series.deleteQuestion") : t("series.question")}</p>
      <div className="space-y-2">
        <button type="button" className={option} disabled={busy || onlyDisabled} onClick={onOnly} autoFocus={!onlyDisabled}>
          <CalendarRange size={18} className="mt-0.5 shrink-0 text-[#69d7ff]" />
          <span><span className="block text-sm font-bold text-[#e8eef8]">{t("series.only")}</span>
            <span className="block text-xs text-[#9aa7bc]">{onlyDisabled ? t("series.onlyDisabled") : del ? t("series.onlyDeleteHint") : t("series.onlyHint")}</span></span>
        </button>
        <button type="button" className={option} disabled={busy} onClick={onAll} autoFocus={onlyDisabled}>
          <Repeat size={18} className="mt-0.5 shrink-0 text-[#69d7ff]" />
          <span><span className="block text-sm font-bold text-[#e8eef8]">{t("series.all")}</span>
            <span className="block text-xs text-[#9aa7bc]">{del ? t("series.allDeleteHint") : dropsExceptions ? t("series.allTimeHint") : t("series.allHint")}</span></span>
        </button>
      </div>
    </AdminDialog>
  )
}
