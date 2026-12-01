import { useTranslation } from "react-i18next"
import { fmtBytes, fmtCount, imageName, percent } from "./jobView"
import { canView } from "./jobView"
import type { Job } from "./types"

interface Props {
  jobs: Job[]
  selectedId: string | null
  onView: (job: Job) => void
  onCancel: (job: Job) => void
  downloadHref: (job: Job) => string
}

const TONE: Record<string, string> = {
  done: "text-emerald-300", failed: "text-rose-300", cancelled: "text-[#9aa7bc]",
  queued: "text-amber-200", running: "text-sky-300", post: "text-sky-300",
}

/** Aufträge des Nutzers im gewählten Projekt: Bild, Zustand, Fortschritt, Fehler, Angaben zum Modell, Knöpfe. */
export function JobList({ jobs, selectedId, onView, onCancel, downloadHref }: Props) {
  const { t } = useTranslation("bild3d")
  if (jobs.length === 0) {
    return (
      <div data-testid="bild3d-empty" className="rounded-[4px] border border-dashed border-[rgb(var(--hh-s-rand,42_54_75))] p-4 text-sm text-[#9aa7bc]">
        <p className="font-medium text-[#e8eef8]">{t("empty_title")}</p>
        <p className="mt-1">{t("empty_hint")}</p>
      </div>
    )
  }
  return (
    <ul className="space-y-2">
      {jobs.map((job) => (
        <li key={job.id} data-job={job.id} data-state={job.state}
          className={`rounded-[4px] border p-3 text-sm ${job.id === selectedId ? "border-sky-400/60" : "border-[rgb(var(--hh-s-rand,42_54_75))]"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#e8eef8]" title={job.image}>{imageName(job.image)}</span>
            <span data-state-text className={TONE[job.state] ?? "text-[#9aa7bc]"}>{t(`state_${job.state}`)}</span>
          </div>
          {job.active && (
            <div className="mt-2" role="progressbar" aria-valuenow={percent(job.progress)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-1.5 overflow-hidden rounded bg-[rgb(var(--hh-s-tief,13_20_32))]">
                <div className="h-full bg-sky-400" style={{ width: `${percent(job.progress)}%` }} />
              </div>
              <span className="text-xs text-[#9aa7bc]">{percent(job.progress)} %</span>
            </div>
          )}
          {job.state === "failed" && (
            <p data-error className="mt-2 rounded bg-rose-500/10 px-2 py-1 text-xs text-rose-200">
              {job.error?.text || t("error_unknown")}{job.error?.code ? ` (${job.error.code})` : ""}
            </p>
          )}
          {canView(job) && job.info && (
            <p data-info className="mt-2 text-xs text-[#9aa7bc]">
              {t("info", {
                triangles: fmtCount(job.info.triangles_out), size: fmtBytes(job.info.bytes_out),
                color: job.info.textured ? t("color_yes") : t("color_no"),
              })}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {canView(job) && (
              <>
                <button type="button" onClick={() => onView(job)}
                  className="rounded-[4px] border border-sky-400/40 px-2 py-1 text-xs text-sky-200 hover:bg-sky-400/10">{t("view")}</button>
                <a href={downloadHref(job)} download
                  className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-2 py-1 text-xs text-[#e8eef8] hover:bg-white/5">{t("download")}</a>
              </>
            )}
            {job.active && (
              <button type="button" onClick={() => onCancel(job)}
                className="rounded-[4px] border border-rose-400/40 px-2 py-1 text-xs text-rose-200 hover:bg-rose-400/10">{t("cancel")}</button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
