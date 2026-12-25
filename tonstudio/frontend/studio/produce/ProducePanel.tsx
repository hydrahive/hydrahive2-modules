import { Download, Loader2, Play, Sparkles } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { audioUrl, fmtDuration } from "../../api"
import { tempoClock } from "../../core/time"
import { takeTrack } from "../../edit/takes"
import type { ProduceJob, Song } from "../../types"
import { failureText } from "../failure"
import { play, seek, usePlayer } from "../player"
import { useStudio } from "../store"
import { compare, openProduce, order, place, ProduceError, useProduce } from "./produceStore"
import { buildPrompt, STYLE_IDS, VOICES, type StyleId, type Wish } from "./prompt"
import { problemOf, templateOf } from "./range"

const box = "rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1.5 text-sm text-[#e8eef8] outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]"
const head = "text-xs font-black text-[#e8eef8]"
const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff] ${on
  ? "border-[#69d7ff] bg-[#163248] text-[#c8f2ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))] text-[#9aa7bc] hover:text-[#e8eef8]"}`
const ERRORS = ["recitation", "prohibited", "credit", "timeout", "no_key", "empty"]

/** Macht aus den Noten eine fertige Aufnahme: Stil wählen, bestellen, vergleichen. */
export function ProducePanel() {
  const song = useStudio((s) => s.song)
  const projectId = useStudio((s) => s.projectId)
  useEffect(() => { if (projectId) void openProduce(projectId) }, [projectId])
  return song ? <Produce key={song.id} song={song} projectId={projectId} /> : null
}

function Produce({ song, projectId }: { song: Song; projectId: string }) {
  const { t, i18n } = useTranslation("tonstudio")
  const loop = usePlayer((s) => s.loop)
  const { model, modelError, jobs, step, share, error } = useProduce()
  const [wish, setWish] = useState<Wish>({ style: "rock", extra: "", faith: "close", lyrics: "", vocals: false, voice: "female" })
  /** Von Hand geänderter Auftrag, `null`: der aus den Angaben */
  const [own, setOwn] = useState<string | null>(null)
  const [count, setCount] = useState(1)
  const template = useMemo(() => templateOf(song, loop), [song, loop])
  const problem = problemOf(template)
  const prompt = own ?? buildPrompt(song, loop?.from ?? 0, wish)
  const change = (patch: Partial<Wish>) => setWish((w) => ({ ...w, ...patch }))
  const dollars = (n: number) => n.toLocaleString(i18n.language, { style: "currency", currency: "USD" })
  const price = model?.price_usd ? dollars(model.price_usd * count) : t("produce_price_unknown")
  const mine = jobs.filter((j) => j.song_id === song.id)
  const running = mine.filter((j) => j.state === "running").length
  const name = own === null && wish.style ? t(`produce_style_${wish.style}`) : wish.extra.trim().slice(0, 60) || t("produce_take")
  const failed = (e: unknown) => (e instanceof ProduceError ? t("produce_silent") : failureText(e, i18n.language, t("offline")))

  return (
    <div data-produce className="grid min-h-0 flex-1 gap-x-4 gap-y-3 overflow-y-auto p-3 text-sm text-[#9aa7bc] min-[900px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <section aria-label={t("produce_style")} className="flex min-w-0 flex-col gap-2">
        <p className={head}>{t("produce_style")}</p>
        <div role="group" aria-label={t("produce_style")} className="flex flex-wrap gap-1.5">
          {STYLE_IDS.map((id: StyleId) => (
            <button key={id} type="button" aria-pressed={wish.style === id} className={chip(wish.style === id)} onClick={() => change({ style: wish.style === id ? null : id })}>{t(`produce_style_${id}`)}</button>
          ))}
        </div>
        <input aria-label={t("produce_extra")} placeholder={t("produce_extra_hint")} maxLength={500} value={wish.extra} onChange={(e) => change({ extra: e.target.value })} className={box} />
        <div role="group" aria-label={t("produce_faith")} className="flex flex-wrap gap-1.5">
          {(["close", "free"] as const).map((f) => <button key={f} type="button" aria-pressed={wish.faith === f} className={chip(wish.faith === f)} onClick={() => change({ faith: f })}>{t(`produce_faith_${f}`)}</button>)}
          <button type="button" aria-pressed={wish.vocals} className={chip(wish.vocals)} onClick={() => change({ vocals: !wish.vocals })}>{t("produce_vocals")}</button>
          {wish.vocals && (
            <select aria-label={t("produce_voice")} value={wish.voice} onChange={(e) => change({ voice: e.target.value as Wish["voice"] })} className={`${box} py-1 text-xs`}>
              {VOICES.map((v) => <option key={v} value={v}>{t(`produce_voice_${v}`)}</option>)}
            </select>
          )}
        </div>
        {wish.vocals && <textarea aria-label={t("produce_lyrics")} placeholder={t("produce_lyrics_hint")} maxLength={6000} rows={4} value={wish.lyrics} onChange={(e) => change({ lyrics: e.target.value })} className={`${box} resize-y`} />}
      </section>

      <section aria-label={t("produce_order")} className="flex min-w-0 flex-col gap-2">
        <p className={head}>{t("produce_order")}</p>
        <p>{t("produce_template", { count: template.tracks, length: fmtDuration(template.to - template.from) })} {loop ? t("produce_range_loop") : t("produce_range_song")}</p>
        {template.withoutRecordings && <p data-no-recordings className="text-amber-200">{t("produce_no_recordings")}</p>}
        {problem && <p className="text-amber-200">{t(`produce_problem_${problem}`)}</p>}
        <details>
          <summary className="cursor-pointer text-xs font-bold hover:text-[#e8eef8]">{t("produce_prompt")}</summary>
          <textarea aria-label={t("produce_prompt")} rows={5} maxLength={12000} value={prompt} onChange={(e) => setOwn(e.target.value)} className={`${box} mt-1 w-full resize-y text-xs`} />
          {own !== null && <CockpitButton className="px-2 py-1" onClick={() => setOwn(null)}>{t("produce_prompt_reset")}</CockpitButton>}
        </details>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs">{t("produce_count")}
            <select value={count} onChange={(e) => setCount(Number(e.target.value))} className={`${box} py-1 text-xs`}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </label>
          <CockpitButton
            tone="primary" data-order className="flex items-center gap-1.5" disabled={!model || step !== null || problem !== null || !prompt.trim() || running + count > 4}
            onClick={() => void order(prompt.trim(), name, count)}
          >{step ? <Loader2 size={14} aria-hidden className="animate-spin" /> : <Sparkles size={14} aria-hidden />}{t("produce_go", { price })}</CockpitButton>
        </div>
        <p role="status" className="text-xs text-[#c8f2ff]">{step && t(`produce_step_${step}`, { share: Math.round(share * 100) })}</p>
        {error !== null && <p role="alert" className="text-rose-200">{failed(error)}</p>}
        {modelError !== null && <p role="alert" className="text-rose-200">{modelError === "none" ? t("produce_no_model") : failed(modelError)}</p>}
        <p className="text-[11px]">{t("produce_privacy", { model: model?.name ?? "Lyria" })}</p>
      </section>

      <section aria-label={t("produce_jobs")} className="flex min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className={head}>{t("produce_jobs")}</p>
          {mine.some((j) => takeTrack(song, j)) && <CockpitButton className="px-2 py-1" title={t("produce_sketch_hint")} onClick={() => compare(null)}>{t("produce_sketch")}</CockpitButton>}
        </div>
        {mine.length === 0 && <p>{t("produce_jobs_empty")}</p>}
        <ul className="flex flex-col gap-1.5">{mine.map((j) => <Job key={j.job_id} job={j} song={song} projectId={projectId} />)}</ul>
      </section>
    </div>
  )
}

function Job({ job, song, projectId }: { job: ProduceJob; song: Song; projectId: string }) {
  const { t } = useTranslation("tonstudio")
  const placing = useProduce((s) => s.placing === job.job_id)
  const id = takeTrack(song, job)
  const track = song.tracks.find((x) => x.id === id)
  function listen() {
    if (!id) return
    compare(id)
    if (usePlayer.getState().state !== "stopped") return
    seek(Math.round(tempoClock(song.tempo_map).toTicks(job.from_s)))
    void play()
  }
  return (
    <li data-job={job.state} className="flex flex-wrap items-center gap-2 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] px-2 py-1.5">
      <span className="min-w-0 flex-1 truncate font-bold text-[#e8eef8]">{job.name || t("produce_take")}</span>
      {(job.state === "running" || placing) && <span role="status" className="flex items-center gap-1.5 text-xs text-[#c8f2ff]"><Loader2 size={12} aria-hidden className="animate-spin" />{placing ? t("produce_placing") : t("produce_running")}</span>}
      {job.result && !placing && (
        <>
          <span className="text-xs tabular-nums">{fmtDuration(job.result.duration)}</span>
          {id
            ? <CockpitButton className="flex items-center gap-1 px-2 py-1" tone={track?.solo ? "primary" : "default"} aria-pressed={track?.solo ?? false} onClick={listen}><Play size={12} aria-hidden />{t("produce_listen")}</CockpitButton>
            : <CockpitButton className="px-2 py-1" onClick={() => void place(job)}>{t("produce_place")}</CockpitButton>}
          <a href={audioUrl(projectId, job.result.source_rel)} download={`${song.title} - ${job.name}.mp3`} aria-label={t("produce_download", { name: job.name })} title={t("produce_download", { name: job.name })} className="rounded-[4px] p-1 hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-[#69d7ff]"><Download size={14} aria-hidden /></a>
        </>
      )}
      {job.state === "error" && <p className="w-full text-xs text-rose-200">{job.code && ERRORS.includes(job.code) ? t(`produce_error_${job.code}`) : job.message}</p>}
    </li>
  )
}
