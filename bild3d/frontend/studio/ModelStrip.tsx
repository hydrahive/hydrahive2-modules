import { useTranslation } from "react-i18next"
import { percent } from "../jobView"
import type { Job } from "../types"
import { jobLabel } from "./studioView"

interface Props {
  jobs: Job[]
  selectedId: string | null
  onSelect: (job: Job) => void
  onNew: () => void
}

const DOT: Record<string, string> = {
  done: "bg-emerald-400", failed: "bg-rose-400", cancelled: "bg-[#7f8ba0]", queued: "bg-amber-300", running: "bg-sky-400",
  post: "bg-sky-400",
}

/** Modell-Leiste oben (immer sichtbar, wie die Objektliste in Bambu Studio): jedes Modell ein Chip; Klick legt es in die
 *  Szene. Laufende zeigen Prozent. „+ Neu“ springt zu „Erzeugen“. */
export function ModelStrip({ jobs, selectedId, onSelect, onNew }: Props) {
  const { t } = useTranslation("bild3d")
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto" data-testid="bild3d-modelstrip" aria-label={t("studio.models_title")}>
      <button type="button" onClick={onNew} data-testid="bild3d-new"
        className="shrink-0 rounded-[4px] border border-[#69d7ff]/45 bg-[#163248] px-2 py-1 text-xs font-bold text-[#c8f2ff] hover:bg-[#1b3d56]">
        + {t("studio.new_model")}
      </button>
      {jobs.length === 0 && <span className="text-xs text-[#7f8ba0]">{t("studio.no_models_yet")}</span>}
      {jobs.map((j) => (
        <button key={j.id} type="button" onClick={() => onSelect(j)} data-model={j.id} aria-pressed={j.id === selectedId}
          title={j.image}
          className={`flex shrink-0 items-center gap-1.5 rounded-[4px] border px-2 py-1 text-xs ${
            j.id === selectedId ? "border-[#69d7ff]/70 bg-[#163248] text-[#e8f7ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))] text-[#c9d3e3] hover:bg-white/5"}`}>
          <span className={`h-2 w-2 rounded-full ${DOT[j.state] ?? "bg-[#7f8ba0]"}`} />
          <span className="max-w-[140px] truncate">{jobLabel(j)}</span>
          {j.active && <span className="text-sky-300">{percent(j.progress)} %</span>}
        </button>
      ))}
    </div>
  )
}
