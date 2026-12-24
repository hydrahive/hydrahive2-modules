import { Download, Trash2 } from "lucide-react"
import { useEffect, useRef, useState, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { fmtDuration } from "../../api"
import type { ExportFile } from "../../types"
import { exportErrorText, kindText, sizeText } from "./exportModel"
import { downloadUrl, removeExport } from "./exportStore"

const icon = "shrink-0 rounded-[4px] p-2 text-[#9aa7bc] outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-[#69d7ff]"

/** Fertige Dateien des Projekts, neueste zuerst. `head` bekommt den Fokus, wenn eine Meldung hierher führt oder ein Eintrag weg ist. */
export function ExportList({ files, loadError, head }: { files: readonly ExportFile[] | null; loadError: unknown; head: RefObject<HTMLHeadingElement | null> }) {
  const { t, i18n } = useTranslation("tonstudio")
  const [asking, setAsking] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const failed = error ?? loadError
  async function remove(id: string) {
    setError(null)
    setAsking(null)
    head.current?.focus()
    try { await removeExport(id) } catch (e) { setError(e) }
  }
  return (
    <section data-export-list className="mt-5 border-t border-[rgb(var(--hh-s-rand,42_54_75))] pt-3">
      <h3 ref={head} tabIndex={-1} className="mb-2 text-xs font-black text-[#e8eef8] outline-none focus-visible:underline">{t("export_list")}</h3>
      {failed !== null && <p role="alert" className="mb-2 text-rose-200">{exportErrorText(failed, i18n.language, t("offline"), t("export_server"))}</p>}
      {files?.length === 0 && loadError === null && <p>{t("export_list_empty")}</p>}
      {files === null && loadError === null && <p role="status">{t("export_list_loading")}</p>}
      <ul className="flex flex-col gap-1.5">
        {files?.map((f) => (
          <li key={f.export_id} data-export-file className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold text-[#e8eef8]" title={f.name}>{f.name}</p>
              <p className="text-[11px] tabular-nums">
                {kindText(f, i18n.language)} · {fmtDuration(Math.round(f.duration))} · {sizeText(f.bytes, i18n.language)} · {new Date(f.created_at).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" })}
              </p>
            </div>
            <a href={downloadUrl(f.export_id)} download aria-label={t("export_download_file", { name: f.name })} title={t("export_download_file", { name: f.name })} className={icon}><Download size={16} aria-hidden /></a>
            <button type="button" aria-expanded={asking === f.export_id} aria-label={t("export_delete_file", { name: f.name })} title={t("export_delete_file", { name: f.name })} onClick={() => setAsking(asking === f.export_id ? null : f.export_id)} className={icon}><Trash2 size={16} aria-hidden /></button>
            {asking === f.export_id && <Ask name={f.name} onYes={() => void remove(f.export_id)} onNo={() => { setAsking(null); head.current?.focus() }} />}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Ask({ name, onYes, onNo }: { name: string; onYes: () => void; onNo: () => void }) {
  const { t } = useTranslation("tonstudio")
  const no = useRef<HTMLButtonElement>(null)
  useEffect(() => no.current?.focus(), [])
  return (
    <div role="group" aria-label={t("export_delete_ask", { name })} className="flex w-full flex-wrap items-center justify-end gap-2 pb-0.5">
      <span className="min-w-0 flex-1 text-xs text-[#e8eef8]">{t("export_delete_sure")}</span>
      <CockpitButton ref={no} onClick={onNo}>{t("export_delete_no")}</CockpitButton>
      <CockpitButton tone="danger" onClick={onYes}>{t("export_delete_yes")}</CockpitButton>
    </div>
  )
}
