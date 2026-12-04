import { useTranslation } from "react-i18next"
import { JobList } from "../JobList"
import type { Job } from "../types"
import { Section } from "./ui"

interface Props {
  jobs: Job[]
  selectedId: string | null
  onSelect: (job: Job) => void
  onCancel: (job: Job) => void
  downloadHref: (job: Job) => string
}

/** Reiter „Modelle“, linke Leiste: alle eigenen Aufträge im Projekt; „Ansehen“ legt das Modell in die Szene. */
export function ModelsTab({ jobs, selectedId, onSelect, onCancel, downloadHref }: Props) {
  const { t } = useTranslation("bild3d")
  return (
    <Section title={t("studio.models_title")}>
      <JobList jobs={jobs} selectedId={selectedId} onView={onSelect} onCancel={onCancel} downloadHref={downloadHref} />
    </Section>
  )
}
