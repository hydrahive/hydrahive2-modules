import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Job } from "../types"
import { errorParts } from "./studioView"
import type { PrepJob } from "./types"
import { Note, Row, Section } from "./ui"

interface Props {
  job: Job | null
  latest: PrepJob | null
  done: PrepJob | null
  onGoPrepare: () => void
  fileHref: (prep: PrepJob, kind: "stl" | "3mf" | "json") => string
}

/** Rechts, in jedem Reiter: Stand „Für den Druck“ des gewählten Modells – nie versteckt. Zustände: keine Vorbereitung,
 *  läuft, fertig (Ampel + Downloads), fehlgeschlagen (Grund; letztes gutes Ergebnis bleibt). */
export function PrintBox({ job, latest, done, onGoPrepare, fileHref }: Props) {
  const { t } = useTranslation("bild3d")
  if (!job || !job.has_model) return null
  const running = latest && (latest.state === "queued" || latest.state === "running")
  const failed = latest && latest.state === "failed" ? latest : null
  const r = done?.report
  const n = (v: number | undefined, d = 1) => (typeof v === "number" ? v.toLocaleString("de-DE", { maximumFractionDigits: d }) : "–")
  return (
    <Section title={t("studio.print_title")}>
      <div data-testid="bild3d-printbox" className="space-y-2">
        {!latest && <Note>{t("studio.print_none")}</Note>}
        {running && <Note>{t("studio.print_running")}</Note>}
        {failed && <Note tone="bad"><span title={errorParts(failed.error).detail}>{t("studio.print_failed")} {errorParts(failed.error).main || t("error_unknown")}</span></Note>}
        {r && (
          <div className="space-y-1" data-testid="bild3d-report">
            {failed && <p className="text-[11px] text-[#7f8ba0]">{t("studio.print_last_good")}</p>}
            <Row k={t("studio.report_watertight")} v={r.watertight ? t("studio.yes") : t("studio.no")} tone={r.watertight ? "ok" : "bad"} />
            <Row k={t("studio.report_fits")} v={r.fits_h3c ? t("studio.yes") : t("studio.no")} tone={r.fits_h3c ? "ok" : "bad"} />
            {r.size_mm && <Row k={t("studio.report_size")} v={`${n(r.size_mm[0])} × ${n(r.size_mm[1])} × ${n(r.size_mm[2])} mm`} />}
            <Row k={t("studio.report_volume")} v={`${n(r.volume_cm3)} cm³`} />
            {!!r.base_mm && <Row k={t("studio.report_base")} v={r.base_done ? `${n(r.base_mm)} mm` : t("studio.not_done")} tone={r.base_done ? "ok" : "warn"} />}
            {!!r.hollow_mm && <Row k={t("studio.report_hollow")} v={r.hollow_done ? `${n(r.hollow_mm)} mm` : t("studio.not_done")} tone={r.hollow_done ? "ok" : "warn"} />}
            {(r.warnings ?? []).map((w) => <Note key={w} tone="warn">{w}</Note>)}
          </div>
        )}
        {done && (
          <div className="flex flex-wrap gap-2">
            {(["3mf", "stl", "json"] as const).map((k) => (
              <a key={k} href={fileHref(done, k)} download data-download={k}
                className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-2 py-1 text-xs text-[#e8eef8] hover:bg-white/5">
                {k.toUpperCase()}
              </a>
            ))}
          </div>
        )}
        <CockpitButton tone={latest ? "default" : "primary"} onClick={onGoPrepare} data-testid="bild3d-go-prepare">
          {latest ? t("studio.print_again") : t("studio.print_go")}
        </CockpitButton>
      </div>
    </Section>
  )
}
