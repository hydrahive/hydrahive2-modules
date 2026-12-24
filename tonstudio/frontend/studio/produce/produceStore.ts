// Produzieren: Vorlage rechnen, hochladen, bestellen, abholen und in den Song legen. Der Auftrag läuft auf dem Server
// weiter, auch wenn die Seite zugeht. Danach liegt die Fassung in der Bibliothek und unter „Aufträge“.
import { create } from "zustand"
import { fetchAudio, tonstudioApi } from "../../api"
import { measureOffset } from "../../core/align"
import { addTake, hearOnly } from "../../edit/takes"
import { renderOffline } from "../../engine/offline"
import { decoder } from "../../engine/samples"
import { isSilent, toWav } from "../../engine/wav"
import type { MusicModel, ProduceJob, Song } from "../../types"
import { editSong } from "../blockActions"
import { bankLoader, sampleRate, usePlayer } from "../player"
import { samplesFor } from "../samples"
import { useStudio } from "../store"
import { problemOf, templateOf } from "./range"

const POLL_MS = 2500

interface ProduceState {
  projectId: string
  model: MusicModel | null
  /** Modell nicht gefunden oder keine Verbindung */
  modelError: unknown
  jobs: ProduceJob[]
  /** Schritt vor dem Bestellen, `share`: Fortschritt beim Rechnen */
  step: "render" | "upload" | "order" | null
  share: number
  error: unknown
  /** Auftrag, dessen Fassung gerade in den Song kommt */
  placing: string | null
}
const EMPTY = { projectId: "", model: null, modelError: null, jobs: [], step: null, share: 0, error: null, placing: null } as const
export const useProduce = create<ProduceState>()(() => ({ ...EMPTY, jobs: [] }))
const set = useProduce.setState
const here = (projectId: string) => useProduce.getState().projectId === projectId

let timer: ReturnType<typeof setTimeout> | undefined

/** Holt Modell und Aufträge des Projekts. Mehrfach aufrufen schadet nicht. */
export async function openProduce(projectId: string): Promise<void> {
  if (!here(projectId)) set({ ...EMPTY, projectId, jobs: [] })
  void refresh(projectId)
  if (useProduce.getState().model) return
  try {
    const model = (await tonstudioApi.models()).find((m) => m.audio_ref) ?? null
    if (here(projectId)) set({ model, modelError: model ? null : "none" })
  } catch (modelError) {
    if (here(projectId)) set({ modelError })
  }
}

async function refresh(projectId: string): Promise<void> {
  clearTimeout(timer)
  const before = useProduce.getState().jobs
  let jobs: ProduceJob[]
  try {
    jobs = await tonstudioApi.produceJobs(projectId)
  } catch {
    jobs = before          // kurz ohne Verbindung: weiter fragen
  }
  if (!here(projectId)) return
  set({ jobs })
  if (jobs.some((j) => j.state === "running")) timer = setTimeout(() => void refresh(projectId), POLL_MS)
  // Nur was hier gerade fertig wurde, kommt von selbst in den Song. Älteres holt man mit dem Knopf.
  for (const job of jobs) if (job.state === "done" && before.some((b) => b.job_id === job.job_id && b.state === "running")) await place(job)
}

/** `count` Fassungen bestellen. Jede kostet Geld, darum genau eine Bestellung je Kennung. */
export async function order(prompt: string, name: string, count: number): Promise<void> {
  const { song, projectId } = useStudio.getState()
  const { step, model } = useProduce.getState()
  if (!song || step || !model) return
  const template = templateOf(song, usePlayer.getState().loop)
  if (problemOf(template)) return
  set({ step: "render", share: 0, error: null })
  try {
    const rate = sampleRate() || 48_000
    const { from, to } = template
    // Eigener Vorrat: Wer währenddessen weiterarbeitet, nimmt der Vorlage sonst Klänge weg.
    const sound = await renderOffline(template.song, { from, to, sampleRate: rate }, bankLoader(projectId), (share) => set({ share }), samplesFor(projectId, rate).fork(template.song))
    if (isSilent(sound)) throw new ProduceError("silent")
    set({ step: "upload" })
    const { source_rel } = await tonstudioApi.produceTemplate(projectId, new File([toWav(sound)], `${song.title.slice(0, 80) || "Song"}.wav`, { type: "audio/wav" }))
    set({ step: "order" })
    for (let i = 0; i < count; i++) {
      const job = await tonstudioApi.produce(projectId, {
        job_id: crypto.randomUUID().replaceAll("-", ""), model: model.id, prompt, template_rel: source_rel, song_id: song.id, name: count > 1 ? `${name} ${i + 1}` : name, from_s: from,
      })
      if (here(projectId)) set({ jobs: [job, ...useProduce.getState().jobs] })
    }
  } catch (error) {
    set({ error })
  }
  set({ step: null })
  if (here(projectId)) void refresh(projectId)
}

export class ProduceError extends Error {
  readonly code: "silent"
  constructor(code: "silent") {
    super(code)
    this.code = code
  }
}

/** Spur, auf der die Fassung im Song liegt */
export const takeTrack = (song: Song | null, job: ProduceJob): string | undefined =>
  song?.tracks.find((t) => t.kind === "audio" && t.clips.some((c) => c.source_rel === job.result?.source_rel))?.id

/** Legt eine fertige Fassung in den Song, den gemessenen Versatz ausgeglichen. */
export async function place(job: ProduceJob): Promise<void> {
  const { song, projectId } = useStudio.getState()
  const { result } = job
  if (!result || song?.id !== job.song_id || takeTrack(song, job) || useProduce.getState().placing === job.job_id) return
  set({ placing: job.job_id, error: null })
  try {
    const rate = sampleRate() || 48_000
    const [template, take] = await Promise.all([job.template_rel, result.source_rel].map((rel) => load(projectId, rel, rate)))
    const { seconds } = measureOffset(template.getChannelData(0), take.getChannelData(0), rate)
    const now = useStudio.getState().song
    if (now?.id === job.song_id && !takeTrack(now, job)) {
      editSong("produce_add", (s) => addTake(s, { name: job.name, source_rel: result.source_rel, duration: Math.min(result.duration, take.duration), at: job.from_s, late: seconds }))
    }
  } catch (error) {
    set({ error })
  }
  set({ placing: null })
}

async function load(projectId: string, rel: string, rate: number): Promise<AudioBuffer> {
  const res = await fetchAudio(projectId, rel)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return decoder(rate)(await res.arrayBuffer())
}

/** Umschalten beim Vergleichen, `null`: die eigene Skizze */
export const compare = (trackId: string | null): void => editSong("produce_compare", (s) => hearOnly(s, trackId), "produce_compare")
