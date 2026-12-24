import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { TARGET_START } from "../mixer/loudnessModel"
import { usePlayer } from "../player"
import { StudioDialog } from "../StudioDialog"
import { useStudio } from "../store"
import { ExportList } from "./ExportList"
import { isMissing, isRunning, keepChoice, readChoice } from "./exportModel"
import { ExportSettings, type Settings } from "./ExportSettings"
import { ExportFailure, ExportMissing, ExportProgress, ExportResult } from "./ExportStatus"
import { cancelExport, openExport, removeExport, startExport, useExport } from "./exportStore"

/** Einstellungen, Fortschritt, Rückfrage oder Ergebnis, darunter immer die fertigen Dateien. */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const loop = usePlayer((s) => s.loop) !== null
  const { step, share, error, missing, report, file, files } = useExport()
  const [settings, setSettings] = useState<Settings>(() => ({ ...readChoice(), name: song?.title ?? "", range: "song" }))
  const [list, setList] = useState<{ loaded: boolean; error: unknown }>({ loaded: false, error: null })
  const head = useRef<HTMLHeadingElement>(null)
  const stage = useRef<HTMLDivElement>(null)

  const phase = isRunning(step) ? "run" : step === "done" && file ? "done" : isMissing(error) ? "missing" : error !== null ? "failed" : "set"
  const load = () => {
    // Läuft noch ein Export des vorigen Projekts, bräche ein Wechsel ihn ab.
    const { projectId } = useStudio.getState(), now = useExport.getState()
    openExport(isRunning(now.step) ? now.projectId : projectId).then(() => setList({ loaded: true, error: null }), (e: unknown) => setList({ loaded: false, error: e }))
  }
  useEffect(load, [])
  // Der Knopf, der eben gedrückt wurde, ist im nächsten Abschnitt weg. Ohne neuen Platz fiele der Fokus aus dem Dialog.
  const shown = useRef(phase)
  useEffect(() => {
    if (shown.current === phase) return
    shown.current = phase
    if (!document.activeElement || document.activeElement === document.body) stage.current?.focus()
  }, [phase])

  const range = loop ? settings.range : "song"
  const go = (despiteMissing = false) => {
    const { name, range: _, ...choice } = settings
    keepChoice(choice)
    void startExport({ ...choice, name: name.trim() || song?.title || t("export_name_start"), range, despiteMissing })
  }
  const discard = async (ids: string[]) => {
    try {
      for (const id of ids) await removeExport(id)
      cancelExport()
    } catch (e) { setList((l) => ({ ...l, error: e })) }
  }
  const footer = phase === "run" ? <><CockpitButton onClick={onClose}>{t("export_background")}</CockpitButton><CockpitButton tone="danger" data-export-cancel onClick={cancelExport}>{t("export_cancel")}</CockpitButton></>
    : phase === "missing" ? <><CockpitButton onClick={cancelExport}>{t("export_cancel")}</CockpitButton><CockpitButton tone="primary" onClick={() => go(true)}>{t("export_anyway")}</CockpitButton></>
      : phase === "done" ? <><CockpitButton onClick={cancelExport}>{t("export_again")}</CockpitButton><CockpitButton onClick={onClose}>{t("close")}</CockpitButton></>
        : <><CockpitButton onClick={onClose}>{t("close")}</CockpitButton><CockpitButton tone="primary" data-export-go disabled={!song} onClick={() => go()}>{t("export_go")}</CockpitButton></>
  return (
    <StudioDialog title={t("export_title")} onClose={onClose} footer={footer}>
      <div className="text-sm text-[#9aa7bc]">
        <div ref={stage} tabIndex={-1} className="outline-none">
          {phase === "failed" && <ExportFailure error={error} missing={missing} song={song} onList={() => head.current?.focus()} onDiscard={(ids) => void discard(ids)} />}
          {(phase === "set" || phase === "failed") && <ExportSettings value={{ ...settings, range }} target={song?.master.loudness_lufs ?? TARGET_START} loop={loop} onChange={(patch) => setSettings((s) => ({ ...s, ...patch }))} />}
          {isRunning(step) && <ExportProgress step={step} share={share} />}
          {phase === "missing" && <ExportMissing missing={missing} song={song} />}
          {phase === "done" && file && <ExportResult file={file} report={report} missing={missing} song={song} />}
        </div>
        <ExportList files={list.loaded || files.length > 0 ? files : null} loadError={list.error} head={head} />
      </div>
    </StudioDialog>
  )
}
