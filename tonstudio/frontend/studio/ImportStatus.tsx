import { Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { reportLines } from "../midi/report"
import { reportLines as musicXmlLines } from "../musicxml/report"
import { CopyrightNote } from "./CopyrightNote"
import { failureText } from "./failure"
import { useImport, type OpenedFile } from "./importStore"
import { StudioDialog } from "./StudioDialog"

const linesOf = ({ kind, report }: OpenedFile, language: string): string[] =>
  kind === "midi" ? reportLines({ ...report, copyright: "" }, language) : musicXmlLines({ ...report, copyright: "" }, language)

/** Fortschritt, Fehler und Bericht beim Öffnen einer MIDI- oder MusicXML-Datei. */
export function ImportStatus() {
  const { t, i18n } = useTranslation("tonstudio")
  const { fileName, step, opened, failure, dismiss } = useImport()
  let problem = ""
  if (failure?.kind === "blocked") problem = t("studio_blocked")
  if (failure?.kind === "not_shown") problem = t("import_not_shown")
  if (failure?.kind === "error") problem = failureText(failure.error, i18n.language, t("offline"))
  return (
    <>
      <div role="status" className={step ? "flex items-center gap-2 rounded-[4px] border border-[#69d7ff]/35 bg-[#69d7ff]/10 px-3 py-2 text-sm text-[#c8f2ff]" : "sr-only"}>
        {step && <><Loader2 size={14} aria-hidden className="animate-spin" /><span>{t(`midi_step_${step}`, { name: fileName })}</span></>}
      </div>
      {problem && (
        <div role="alert" className="flex items-center gap-3 rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
          <span className="min-w-0 flex-1 break-words">{fileName}: {problem}</span>
          <CockpitButton onClick={dismiss}>{t("close")}</CockpitButton>
        </div>
      )}
      {opened && (
        <StudioDialog title={opened.kind === "midi" ? t("import_done") : t("import_done_score")} onClose={dismiss} footer={<CockpitButton tone="primary" onClick={dismiss}>{t("ok")}</CockpitButton>}>
          <div className="flex flex-col gap-3 text-sm text-[#e8eef8]">
            <p className="break-words font-bold">{fileName}</p>
            {opened.report.copyright ? <CopyrightNote text={opened.report.copyright} /> : <p className="text-[#9aa7bc]">{t("copyright_none")}</p>}
            <ul className="list-disc space-y-1 pl-5">
              {linesOf(opened, i18n.language).map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
        </StudioDialog>
      )}
    </>
  )
}
