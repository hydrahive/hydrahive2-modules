import { Download, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { audioUrl } from "../api"
import { exportErrorText, isRunning, isTooLarge, percent } from "../studio/export/exportModel"
import { cancelExport, downloadUrl, startExport, useExport } from "../studio/export/exportStore"
import { ExportError } from "../studio/export/job"
import { guardExport } from "../studio/export/leaveGuard"
import { failureText } from "../studio/failure"
import { openProduce, order, useProduce } from "../studio/produce/produceStore"
import { buildPrompt, STYLE_IDS, type StyleId } from "../studio/produce/prompt"
import { problemOf, templateOf } from "../studio/produce/range"
import { useStudio } from "../studio/store"
import type { Song } from "../types"
import { stopSong, styleOf, type Style } from "./easyStore"
import { ALERT, BUTTON, CHOSEN, INPUT, SOFT, STRONG } from "./look"

if (typeof window !== "undefined") guardExport()

const BOX = "flex flex-col gap-4 rounded-2xl bg-[rgb(var(--hh-s-box,23_32_48))] p-6"
const HEAD = "text-2xl font-bold text-[#e8eef8]"
/** Passender KI-Stil zum gewählten Song-Stil */
const LIKE: Record<Style, StyleId> = { rock: "rock", synthwave: "synthwave", ballad: "pop", house: "techno", hiphop: "hiphop", folk: "folk" }
const ERRORS = ["recitation", "prohibited", "credit", "timeout", "no_key", "empty"]

/** Schritt 4: als Datei speichern oder von der KI einspielen lassen */
export function FinishStep({ song, projectId }: { song: Song; projectId: string }) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const [name, setName] = useState(song.title)
  // Ohne Namen lässt sich kein Song speichern. Solange das Feld leer ist, behält er den alten.
  const rename = (text: string) => { setName(text); if (text.trim()) change("title", (s) => ({ ...s, title: text.trim() }), "title") }
  return (
    <>
      <label className={`flex max-w-xl flex-col gap-1.5 text-base ${SOFT}`}>{t("easy_name")}
        <input data-name value={name} maxLength={200} className={`${INPUT} text-lg`} onChange={(e) => rename(e.target.value)} onBlur={() => { if (!name.trim()) setName(song.title) }} />
      </label>
      <div className="grid items-start gap-5 lg:grid-cols-2"><SaveFile song={song} /><Recording song={song} projectId={projectId} /></div>
    </>
  )
}

function SaveFile({ song }: { song: Song }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { step, share, error, file, asked } = useExport()
  const mine = asked?.songId === song.id, running = isRunning(step)
  const done = running ? percent(step, share, "file") : 0
  const why = (e: unknown) => (isTooLarge(e) ? t("export_too_large") : e instanceof ExportError ? t(`export_problem_${e.code}`) : exportErrorText(e, i18n.language, t("export_offline"), t("easy_save_failed")))
  // Ein altes Ergebnis passte nicht mehr zum Song, sobald man ihn geändert hat.
  useEffect(() => () => { if (!isRunning(useExport.getState().step)) cancelExport() }, [])
  return (
    <section className={BOX} data-save={running ? "running" : mine && step === "done" ? "done" : "idle"}>
      <h2 className={HEAD}>{t("easy_save")}</h2>
      <p className={`text-base ${SOFT}`}>{t("easy_save_text")}</p>
      {running ? (
        <div>
          <div role="progressbar" aria-label={t("easy_saving")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={done} className="h-3 overflow-hidden rounded-full bg-[rgb(var(--hh-s-tief,14_20_31))]"><div className="h-full bg-[#69d7ff]" style={{ width: `${done}%` }} /></div>
          <p role="status" className={`mt-2 text-base ${SOFT}`}>{t("easy_saving")}</p>
        </div>
      ) : mine && step === "done" && file ? (
        <>
          <p role="status" className="text-lg font-bold text-emerald-200">{t("easy_saved")}</p>
          <a href={downloadUrl(file.export_id)} download data-download className={`${STRONG} flex items-center justify-center gap-2`}><Download size={20} aria-hidden />{t("easy_download")}</a>
        </>
      ) : (
        <button type="button" data-export className={STRONG} onClick={() => void startExport({ kind: "file", format: "mp3", bits: 24, bitrate: 320, sample_rate: 48000, loudness: "target", range: "song", name: song.title.trim() || t("export_name_start") })}>{t("easy_save_go")}</button>
      )}
      {mine && error !== null && <p role="alert" className={ALERT}>{why(error)}</p>}
    </section>
  )
}

function Recording({ song, projectId }: { song: Song; projectId: string }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { model, modelError, jobs, step, error } = useProduce()
  const [style, setStyle] = useState<StyleId>(() => { const own = styleOf(song.id); return own ? LIKE[own] : "pop" })
  useEffect(() => void openProduce(projectId), [projectId])
  const problem = problemOf(templateOf(song, null))
  const price = model?.price_usd ? model.price_usd.toLocaleString(i18n.language, { style: "currency", currency: "USD" }) : t("produce_price_unknown")
  const mine = jobs.filter((j) => j.song_id === song.id)
  const busy = step !== null || mine.some((j) => j.state === "running")
  const go = () => void order(buildPrompt(song, 0, { style, extra: "", faith: "close", lyrics: "", vocals: false, voice: "female" }), t(`produce_style_${style}`), 1, true)
  const failed = error ?? (modelError === "none" ? null : modelError)
  return (
    <section className={BOX}>
      <h2 className={HEAD}>{t("easy_ai")}</h2>
      <p className={`text-base ${SOFT}`}>{t("easy_ai_text")}</p>
      <div role="group" aria-label={t("easy_ai_style")} className="flex flex-wrap gap-2">
        {STYLE_IDS.map((id) => <button key={id} type="button" aria-pressed={style === id} className={style === id ? CHOSEN : BUTTON} onClick={() => setStyle(id)}>{t(`produce_style_${id}`)}</button>)}
      </div>
      <button type="button" data-order disabled={!model || busy || problem !== null} className={`${STRONG} flex items-center justify-center gap-2`} onClick={go}>
        {busy && <Loader2 size={20} aria-hidden className="animate-spin" />}{busy ? t("easy_ai_running") : t("easy_ai_go", { price })}
      </button>
      {problem && <p className="text-base text-amber-200">{t(`produce_problem_${problem}`)}</p>}
      {modelError === "none" && <p className="text-base text-amber-200">{t("produce_no_model")}</p>}
      {failed !== null && <p role="alert" className={ALERT}>{failureText(failed, i18n.language, t("offline"))}</p>}
      <ul className="flex flex-col gap-3">
        {mine.map((job) => (
          <li key={job.job_id} data-take={job.state} className="flex flex-col gap-2 text-base text-[#e8eef8]">
            <b>{job.name || t("produce_take")}</b>
            {job.state === "running" && <span role="status" className={SOFT}>{t("easy_ai_running")}</span>}
            {job.state === "error" && <span className="text-rose-200">{job.code && ERRORS.includes(job.code) ? t(`produce_error_${job.code}`) : job.message}</span>}
            {job.result && (
              <div className="flex flex-wrap items-center gap-3">
                <audio controls preload="none" src={audioUrl(projectId, job.result.source_rel)} className="min-w-0 flex-1" onPlay={stopSong} />
                <a href={audioUrl(projectId, job.result.source_rel)} download={`${song.title} - ${job.name}.mp3`} className={BUTTON}>{t("easy_download")}</a>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
