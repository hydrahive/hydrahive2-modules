import { useTranslation } from "react-i18next"
import type { PrepJob } from "./types"
import { Note, Row, Section } from "./ui"

interface Props {
  prep: PrepJob | null
  fileHref: (kind: "stl" | "3mf" | "json") => string
  showing: "before" | "after"
}

/** Prüfbericht eines Vorbereiten-Auftrags als Ampel (rechte Leiste im Reiter „Druck vorbereiten“). */
export function PrepReportPanel({ prep, fileHref, showing }: Props) {
  const { t } = useTranslation("bild3d")
  if (!prep) return <Section title={t("studio.report_title")}><Note>{t("studio.report_none")}</Note></Section>
  const r = prep.report
  const n = (v: number | undefined, d = 1) => (typeof v === "number" ? v.toLocaleString("de-DE", { maximumFractionDigits: d }) : "–")
  return (
    <Section title={t("studio.report_title")}>
      <Row k={t("studio.report_state")} v={t(`state_${prep.state}`)} tone={prep.state === "done" ? "ok" : prep.state === "failed" ? "bad" : undefined} />
      {prep.state === "failed" && <Note tone="bad">{prep.error?.text || t("error_unknown")}{prep.error?.code ? ` (${prep.error.code})` : ""}</Note>}
      {r && (
        <div className="space-y-1" data-testid="bild3d-report">
          <Row k={t("studio.report_watertight")} v={r.watertight ? t("studio.yes") : t("studio.no")} tone={r.watertight ? "ok" : "bad"} />
          <Row k={t("studio.report_fits")} v={r.fits_h3c ? t("studio.yes") : t("studio.no")} tone={r.fits_h3c ? "ok" : "bad"} />
          {r.size_mm && <Row k={t("studio.report_size")} v={`${n(r.size_mm[0])} × ${n(r.size_mm[1])} × ${n(r.size_mm[2])} mm`} />}
          <Row k={t("studio.report_volume")} v={`${n(r.volume_cm3)} cm³`} />
          <Row k={t("studio.report_triangles")} v={n(r.triangles, 0)} />
          {!!r.base_mm && <Row k={t("studio.report_base")} v={r.base_done ? `${n(r.base_mm)} mm` : t("studio.not_done")} tone={r.base_done ? "ok" : "warn"} />}
          {!!r.hollow_mm && <Row k={t("studio.report_hollow")} v={r.hollow_done ? `${n(r.hollow_mm)} mm` : t("studio.not_done")} tone={r.hollow_done ? "ok" : "warn"} />}
          {(r.warnings ?? []).map((w) => <Note key={w} tone="warn">{w}</Note>)}
        </div>
      )}
      {prep.state === "done" && (
        <div className="flex flex-wrap gap-2 pt-1">
          {(["3mf", "stl", "json"] as const).map((k) => (
            <a key={k} href={fileHref(k)} download
              className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-2 py-1 text-xs text-[#e8eef8] hover:bg-white/5">
              {k.toUpperCase()}
            </a>
          ))}
        </div>
      )}
      {prep.state === "done" && <p className="text-[11px] text-[#7f8ba0]">{showing === "after" ? t("studio.showing_after") : t("studio.showing_before")}</p>}
    </Section>
  )
}
