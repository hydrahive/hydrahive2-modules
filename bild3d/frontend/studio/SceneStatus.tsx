import { useTranslation } from "react-i18next"
import { percent } from "../jobView"
import type { Job } from "../types"
import type { PrepJob } from "./types"
import { jobLabel } from "./studioView"

/** Überlagerung in der Szene: was gerade mit dem gewählten Modell passiert (statt es in Listen suchen zu müssen). */
export function SceneStatus({ job, prep }: { job: Job | null; prep: PrepJob | null }) {
  const { t } = useTranslation("bild3d")
  let text = ""
  let tone = "border-sky-400/40 bg-[#0f1c2b]/90 text-sky-100"
  let pct: number | null = null
  if (!job) {
    text = t("studio.status_none")
    tone = "border-[rgb(var(--hh-s-rand,42_54_75))] bg-black/50 text-[#c9d3e3]"
  } else if (job.active) {
    text = t("studio.status_creating", { name: jobLabel(job) })
    pct = percent(job.progress)
  } else if (job.state === "failed") {
    text = `${t("studio.status_create_failed")} ${job.error?.text ?? ""}`.trim()
    tone = "border-rose-400/40 bg-[#2b1216]/90 text-rose-100"
  } else if (job.state === "cancelled") {
    text = t("studio.status_cancelled")
    tone = "border-[rgb(var(--hh-s-rand,42_54_75))] bg-black/50 text-[#c9d3e3]"
  } else if (prep && (prep.state === "queued" || prep.state === "running")) {
    text = t("studio.status_preparing")
  } else {
    return null
  }
  return (
    <div className={`pointer-events-none max-w-[520px] rounded-[6px] border px-3 py-2 text-sm shadow-lg ${tone}`} data-testid="bild3d-scene-status">
      <p>{text}</p>
      {pct !== null && (
        <div className="mt-1.5 h-1.5 w-64 max-w-full overflow-hidden rounded bg-black/40" role="progressbar" aria-valuenow={pct}>
          <div className="h-full bg-sky-400 transition-all" style={{ width: `${Math.max(pct, 3)}%` }} />
        </div>
      )}
    </div>
  )
}
