import { useTranslation } from "react-i18next"
import type { Job } from "../types"
import { fitsH3C, fmtLength, fmtSize } from "./sceneMath"
import type { ModelInfo } from "./StudioScene"
import { Note, Row, Section } from "./ui"
import { jobLabel } from "./studioView"

/** Modell in der Szene (rechte Leiste, in jedem Reiter oben). Maße sind die DRUCKGRÖSSE in der Szene (mm); die echte
 *  Größe der Web-Datei steht als eigene Zeile, damit „1 m“ nicht das Bett sprengt. */
export function ModelProps({ job, info, showingAfter }: { job: Job | null; info: ModelInfo | null; showingAfter: boolean }) {
  const { t } = useTranslation("bild3d")
  if (!job) return <Section title={t("studio.props_title")}><Note>{t("studio.props_none")}</Note></Section>
  const fits = info ? fitsH3C(info.size) : null
  return (
    <Section title={t("studio.props_title")}>
      <p className="truncate text-sm text-[#e8eef8]" title={job.image}>{jobLabel(job)}</p>
      <p className="text-[11px] text-[#7f8ba0]">{showingAfter ? t("studio.props_showing_after") : t("studio.props_showing_scaled")}</p>
      <Row k={t("studio.props_size")} v={info ? fmtSize(info.size) : "–"} />
      {info && !showingAfter && <Row k={t("studio.props_file_height")} v={fmtLength(info.fileHeightMm)} />}
      <Row k={t("studio.props_triangles")} v={info ? info.triangles.toLocaleString("de-DE") : "–"} />
      <Row k={t("studio.props_color")} v={info ? (info.textured ? t("color_yes") : t("color_no")) : "–"} />
      {fits !== null && <Row k={t("studio.props_fits")} v={fits ? t("studio.yes") : t("studio.no")} tone={fits ? "ok" : "bad"} />}
    </Section>
  )
}
