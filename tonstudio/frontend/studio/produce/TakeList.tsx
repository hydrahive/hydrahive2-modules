import { Download, Loader2, Play } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { audioUrl, fmtDuration } from "../../api"
import type { Score } from "../../core/similarity"
import { takeTrack } from "../../edit/takes"
import type { ProduceJob, Song } from "../../types"
import { failureText } from "../failure"
import { cancelMeasure, endCompare, evenHint, hear, measure, useCompare, wantEven } from "./compareStore"
import { EditTake } from "./EditTake"
import { place, useProduce } from "./produceStore"

const ERRORS = ["recitation", "prohibited", "credit", "timeout", "no_key", "empty"]
const small = "px-2 py-1"

/** Fassungen des Songs: anhören, mit der Skizze vergleichen, messen */
export function TakeList({ jobs, song, projectId }: { jobs: readonly ProduceJob[]; song: Song; projectId: string }) {
  const { t } = useTranslation("tonstudio")
  const heard = useCompare((s) => s.heard)
  // Ohne diesen Reiter stünde nirgends, dass die Wiedergabe lauter oder leiser ist als der Song.
  useEffect(() => endCompare, [])
  const placed = jobs.filter((j) => takeTrack(song, j))
  const partner = placed.find((j) => j.job_id === heard?.job.job_id) ?? placed[0]
  const sketch = heard !== null && heard.trackId === null
  return (
    <section aria-label={t("produce_jobs")} className="flex min-w-0 flex-col gap-2">
      {/* Bleibt beim Rollen stehen: Was gerade lauter oder leiser gespielt wird, muss immer zu sehen sein. */}
      <div data-takes-head className="sticky -top-3 z-10 -mt-3 flex flex-col gap-2 bg-[rgb(var(--hh-s-box,23_32_48))] pb-1 pt-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-black text-[#e8eef8]">{t("produce_jobs")}</p>
          {partner && <CockpitButton className={small} tone={sketch ? "primary" : "default"} aria-pressed={sketch} title={t("produce_sketch_hint")} onClick={() => hear(partner, true)}>{t("produce_sketch")}</CockpitButton>}
        </div>
        <EvenNote />
      </div>
      {jobs.length === 0 && <p>{t("produce_jobs_empty")}</p>}
      <ul className="flex flex-col gap-1.5">{jobs.map((j) => <Take key={j.job_id} job={j} song={song} projectId={projectId} />)}</ul>
      {jobs.some((j) => j.result) && <p data-score-about className="text-xs">{t("produce_score_about")}</p>}
    </section>
  )
}

/** Sagt beim Vergleichen, ob alles gleich laut klingt, und schaltet es aus und ein. */
function EvenNote() {
  const { t, i18n } = useTranslation("tonstudio")
  const state = useCompare(), hint = evenHint(state)
  const db = (state.trim ?? 0).toLocaleString(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" })
  return (
    <div data-even={hint ?? "none"} className={hint ? "flex flex-wrap items-center gap-2" : ""}>
      <p role="status" className={`min-w-0 flex-1 text-xs ${hint === "on" ? "text-[#c8f2ff]" : "text-amber-200"}`}>{hint && t(`produce_even_${hint}`, { db })}</p>
      {(hint === "on" || hint === "off") && <CockpitButton className={small} onClick={() => wantEven(hint === "off")}>{hint === "on" ? t("produce_even_stop") : t("produce_even_start")}</CockpitButton>}
    </div>
  )
}

function Take({ job, song, projectId }: { job: ProduceJob; song: Song; projectId: string }) {
  const { t } = useTranslation("tonstudio")
  const placing = useProduce((s) => s.placing === job.job_id)
  const [editing, setEditing] = useState(false)
  const id = takeTrack(song, job)
  const track = song.tracks.find((x) => x.id === id)
  return (
    <li data-job={job.state} className="flex flex-wrap items-center gap-2 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] px-2 py-1.5">
      <span className="min-w-0 flex-1 truncate font-bold text-[#e8eef8]">{job.name || t("produce_take")}</span>
      {(job.state === "running" || placing) && <span role="status" className="flex items-center gap-1.5 text-xs text-[#c8f2ff]"><Loader2 size={12} aria-hidden className="animate-spin" />{placing ? t("produce_placing") : t("produce_running")}</span>}
      {job.result && !placing && (
        <>
          <span className="text-xs tabular-nums">{fmtDuration(job.result.duration)}</span>
          {id
            ? <CockpitButton className={`flex items-center gap-1 ${small}`} tone={track?.solo ? "primary" : "default"} aria-pressed={track?.solo ?? false} onClick={() => hear(job)}><Play size={12} aria-hidden />{t("produce_listen")}</CockpitButton>
            : <CockpitButton className={small} onClick={() => void place(job)}>{t("produce_place")}</CockpitButton>}
          <a href={audioUrl(projectId, job.result.source_rel)} download={`${song.title} - ${job.name}.mp3`} aria-label={t("produce_download", { name: job.name })} title={t("produce_download", { name: job.name })} className="rounded-[4px] p-1 hover:text-[#e8eef8]"><Download size={14} aria-hidden /></a>
        </>
      )}
      {job.edit && <span data-edit-from className="w-full text-xs">{t("edit_from", { name: job.edit.source_name || t("produce_take"), did: t(`edit_did_${job.edit.kind}`) })}</span>}
      {job.lyrics_version != null && <span data-sung={job.lyrics_version} className="w-full text-xs">{t("lyrics_version", { version: job.lyrics_version })}</span>}
      {job.result && <Scores job={job} />}
      {job.result && job.vocals === false && !editing && <CockpitButton className="px-1.5 py-0.5 text-xs" aria-label={t("edit_title", { name: job.name || t("produce_take") })} onClick={() => setEditing(true)}>{t("edit_open")}</CockpitButton>}
      {job.result && job.vocals !== false && <p data-edit-refused className="w-full text-xs">{job.vocals ? t("edit_not_vocals") : t("edit_not_known")}</p>}
      {editing && <EditTake job={job} song={song} onClose={() => setEditing(false)} />}
      {job.state === "error" && <p className="w-full text-xs text-rose-200">{job.edit && job.code === "recitation" ? t("edit_error_recitation") : job.code && ERRORS.includes(job.code) ? t(`produce_error_${job.code}`) : job.message}</p>}
    </li>
  )
}

/** Töne und Rhythmus im Vergleich zur Vorlage, jede Zahl mit ihrem Zufallswert */
function Scores({ job }: { job: ProduceJob }) {
  const { t, i18n } = useTranslation("tonstudio")
  const found = useCompare((s) => s.results[job.job_id])
  const measuring = useCompare((s) => s.measuring.includes(job.job_id))
  const failure = useCompare((s) => (s.failure?.jobId === job.job_id ? s.failure : null))
  const name = job.name || t("produce_take")
  const score = (label: string, { value, chance }: Score) => (
    <span className="whitespace-nowrap">{label} <b className="text-[#e8eef8]">{Math.round(value)}</b> ({t("produce_score_chance", { n: Math.round(chance) })})</span>
  )
  return (
    <div data-scores={found ? "done" : measuring ? "running" : "none"} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
      <span role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {measuring && <span className="flex items-center gap-1.5 text-[#c8f2ff]"><Loader2 size={12} aria-hidden className="animate-spin" />{t("produce_measuring")}</span>}
        {found && <>{score(t("produce_tones"), found.tones)}{score(t("produce_rhythm"), found.rhythm)}</>}
        {found && (job.edit?.kind === "isolate" || job.edit?.kind === "extend") && <span data-scores-note className="w-full text-amber-200">{job.edit.kind === "isolate" ? t("edit_scores_isolate") : t("edit_scores_extend")}</span>}
        {found && !found.sure && <span className="w-full text-amber-200">{t("produce_unsure")}</span>}
      </span>
      {measuring && <CockpitButton className="px-1.5 py-0.5" aria-label={t("produce_measure_cancel_of", { name })} onClick={() => cancelMeasure(job.job_id)}>{t("produce_measure_cancel")}</CockpitButton>}
      {!found && !measuring && <CockpitButton className="px-1.5 py-0.5" aria-label={t("produce_measure_of", { name })} onClick={() => measure(job)}>{t("produce_measure")}</CockpitButton>}
      {failure && <span role="alert" className="w-full text-rose-200">{t("produce_measure_failed", { reason: failureText(failure.error, i18n.language, t("offline")) })}</span>}
    </div>
  )
}
