import { Check, Loader2, TriangleAlert } from "lucide-react"
import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { useStudio } from "../store"
import { ExportDialog } from "./ExportDialog"
import { isRunning, percent } from "./exportModel"
import { cancelExport, useExport } from "./exportStore"
import { guardExport } from "./leaveGuard"

if (typeof window !== "undefined") guardExport()

/** Öffnet den Dialog zum Exportieren und zeigt bei geschlossenem Dialog, wie weit der Export ist. */
export function ExportButton() {
  const { t } = useTranslation("tonstudio")
  const hasSong = useStudio((s) => s.song !== null)
  const { step, share, error, asked } = useExport()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => {
    setOpen(false)
    // Gelesen ist gelesen: Ergebnis und Fehler stehen beim nächsten Öffnen nicht mehr da. Ein laufender Export läuft weiter.
    if (!isRunning(useExport.getState().step)) cancelExport()
  }, [])
  const running = isRunning(step)
  const text = running ? t("export_button_running", { percent: percent(step, share, asked?.options.kind) }) : step === "done" ? t("export_button_done") : error !== null ? t("export_button_failed") : t("export_button")
  return (
    <>
      <CockpitButton
        data-export={running ? "running" : step === "done" ? "done" : error !== null ? "failed" : "idle"} aria-haspopup="dialog" title={t("export_hint")}
        className="flex items-center gap-1.5 tabular-nums" tone={step === "done" ? "primary" : "default"} disabled={!hasSong && step === null && error === null} onClick={() => setOpen(true)}
      >
        {running ? <Loader2 size={14} aria-hidden className="animate-spin" /> : step === "done" ? <Check size={14} aria-hidden /> : error !== null && <TriangleAlert size={14} aria-hidden />}
        {text}
      </CockpitButton>
      {!open && <span role="status" className="sr-only">{!running && (step === "done" || error !== null) && text}</span>}
      {open && <ExportDialog onClose={close} />}
    </>
  )
}
