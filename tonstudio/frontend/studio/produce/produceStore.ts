// Produzieren: Vorlage rechnen, hochladen, bestellen, abholen und in den Song legen. Der Auftrag läuft auf dem Server
// weiter, auch wenn die Seite zugeht. Danach liegt die Fassung in der Bibliothek und unter „Aufträge“.
import { create } from "zustand"
import { tonstudioApi } from "../../api"
import { addTake, hearOnly, takeTrack } from "../../edit/takes"
import { renderOffline } from "../../engine/offline"
import { isSilent, toWav, wavScale } from "../../engine/wav"
import type { EditKind, MusicModel, ProduceJob } from "../../types"
import { editSong } from "../blockActions"
import { bankLoader, sampleRate, usePlayer } from "../player"
import { samplesFor } from "../samples"
import { readyToSing, sungVersion } from "../lyrics/lyricsStore"
import { useStudio } from "../store"
import { loadSound } from "./loadSound"
import { vocalsIn } from "./prompt"
import { problemOf, templateOf } from "./range"
import { lateOf } from "./takeOffset"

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

/** Kommt eine fertige Fassung von selbst in den Song? In der einfachen Ansicht nicht: Dort klänge der Song sonst plötzlich ganz anders. */
let placing = true
export const setPlacing = (on: boolean): void => { placing = on }
/** Dort bestellte Fassungen kommen auch später nie von selbst hinein, egal welche Ansicht offen ist, wenn sie fertig werden. */
const aside = new Set<string>()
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
  if (!placing) return
  for (const job of jobs) if (job.state === "done" && !aside.has(job.job_id) && before.some((b) => b.job_id === job.job_id && b.state === "running")) await place(job)
}

/** `count` Fassungen bestellen. Jede kostet Geld, darum genau eine Bestellung je Kennung. `beside`: Sie bleiben neben dem Song. */
export async function order(prompt: string, name: string, count: number, beside = false): Promise<void> {
  const { song, projectId } = useStudio.getState()
  const { step, model } = useProduce.getState()
  if (!song || step || !model) return
  const template = templateOf(song, usePlayer.getState().loop)
  if (problemOf(template)) return
  set({ step: "render", share: 0, error: null })
  try {
    if (!await readyToSing(song.id, prompt)) throw new ProduceError("lyrics")
    const lyrics_version = sungVersion(song.id, prompt)
    const rate = sampleRate() || 48_000
    const { from, to } = template
    // Eigener Vorrat: Wer währenddessen weiterarbeitet, nimmt der Vorlage sonst Klänge weg.
    const sound = await renderOffline(template.song, { from, to, sampleRate: rate }, bankLoader(projectId), (share) => set({ share }), samplesFor(projectId, rate).fork(template.song))
    if (isSilent(sound)) throw new ProduceError("silent")
    set({ step: "upload" })
    const { source_rel } = await tonstudioApi.produceTemplate(projectId, new File([toWav(sound)], `${song.title.slice(0, 80) || "Song"}.wav`, { type: "audio/wav" }))
    set({ step: "order" })
    for (let i = 0; i < count; i++) {
      const job_id = newJobId()
      if (beside) aside.add(job_id)
      const job = await tonstudioApi.produce(projectId, {
        job_id, model: model.id, prompt, template_rel: source_rel, song_id: song.id, name: count > 1 ? `${name} ${i + 1}` : name, from_s: from,
        template_gain_db: 20 * Math.log10(wavScale(sound)), lyrics_version, vocals: vocalsIn(prompt),
      })
      if (here(projectId)) set({ jobs: [job, ...useProduce.getState().jobs] })
    }
  } catch (error) {
    set({ error })
  }
  set({ step: null })
  if (here(projectId)) void refresh(projectId)
}

export const newJobId = (): string => crypto.randomUUID().replaceAll("-", "")

/** Bestellt eine Änderung an einer fertigen Fassung. Dieselbe `job_id` bestellt der Server nie zweimal. Scheitert es, wirft die Funktion. */
export async function orderEdit(source: ProduceJob, kind: EditKind, prompt: string, name: string, job_id: string): Promise<void> {
  const { projectId, model, jobs } = useProduce.getState()
  if (!source.result || !model || jobs.some((j) => j.job_id === job_id)) return
  // Vorlage, Songstelle und Aussteuerung nimmt der Server aus der Begleitdatei der Ausgangsfassung.
  const job = await tonstudioApi.produce(projectId, {
    job_id, model: model.id, prompt, template_rel: source.template_rel, song_id: source.song_id, name: name.slice(0, 120), from_s: source.from_s, vocals: vocalsIn(prompt), edit: { source_rel: source.result.source_rel, kind },
  })
  if (!here(projectId)) return
  set({ jobs: [job, ...useProduce.getState().jobs.filter((j) => j.job_id !== job_id)] })
  void refresh(projectId)
}

export class ProduceError extends Error {
  /** `lyrics`: Der Liedtext ließ sich nicht speichern. */
  readonly code: "silent" | "lyrics"
  constructor(code: "silent" | "lyrics") {
    super(code)
    this.code = code
  }
}

/** Legt eine fertige Fassung in den Song, den gemessenen Versatz ausgeglichen. */
export async function place(job: ProduceJob): Promise<void> {
  const { song, projectId } = useStudio.getState()
  const { result } = job
  if (!result || song?.id !== job.song_id || takeTrack(song, job) || useProduce.getState().placing === job.job_id) return
  set({ placing: job.job_id, error: null })
  try {
    const rate = sampleRate() || 48_000
    const [template, take] = await Promise.all([job.template_rel, result.source_rel].map((rel) => loadSound(projectId, rel, rate)))
    // Die Ausgangsfassung kann inzwischen gelöscht sein, dann muss die Vorlage reichen.
    const source = job.edit ? await loadSound(projectId, job.edit.source_rel, rate).catch(() => null) : null
    const late = lateOf(template.getChannelData(0), take.getChannelData(0), source?.getChannelData(0) ?? null, rate)
    const now = useStudio.getState().song
    if (now?.id === job.song_id && !takeTrack(now, job)) {
      editSong("produce_add", (s) => addTake(s, { name: job.name, source_rel: result.source_rel, duration: Math.min(result.duration, take.duration), at: job.from_s, late }))
    }
  } catch (error) {
    set({ error })
  }
  set({ placing: null })
}

/** Umschalten beim Vergleichen, `null`: die eigene Skizze */
export const compare = (trackId: string | null): void => editSong("produce_compare", (s) => hearOnly(s, trackId), "produce_compare")
