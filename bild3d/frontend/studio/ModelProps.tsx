import { useTranslation } from "react-i18next"
import type { Job } from "../types"
import { fitsH3C, fmtSize } from "./sceneMath"
import type { ModelInfo } from "./StudioScene"
import { Note, Row, Section } from "./ui"

/** Eigenschaften des Modells in der Szene (rechte Leiste, in jedem Reiter oben). Maße gemessen in der Szene (mm). */
export function ModelProps({ job, info }: { job: Job | null; info: ModelInfo | null }) {
  const { t } = useTranslation("bild3d")
  if (!job) return <Section title={t("studio.props_title")}><Note>{t("studio.props_none")}</Note></Section>
  const fits = info ? fitsH3C(info.size) : null
  return (
    <Section title={t("studio.props_title")}>
      <p className="truncate text-sm text-[#e8eef8]" title={job.name}>{job.name}</p>
      <Row k={t("studio.props_size")} v={info ? fmtSize(info.size) : "–"} />
      <Row k={t("studio.props_triangles")} v={info ? info.triangles.toLocaleString("de-DE") : "–"} />
      <Row k={t("studio.props_color")} v={info ? (info.textured ? t("color_yes") : t("color_no")) : "–"} />
      {fits !== null && <Row k={t("studio.props_fits")} v={fits ? t("studio.yes") : t("studio.no")} tone={fits ? "ok" : "bad"} />}
    </Section>
  )
}
