// Fassungen vergleichen: messen, umschalten und dabei gleich laut machen. Der Ausgleich sitzt ganz am Ende der Wiedergabe
// (`setListenGain`). Song, Verlauf, Speichern, Export und Einfrieren wissen nichts davon.
import { create } from "zustand"
import { tempoClock } from "../../core/time"
import { hearOnly, takeTrack } from "../../edit/takes"
import { compareSounds } from "../../engine/compareSounds"
import type { Comparison } from "../../engine/comparison"
import type { ProduceJob, Song } from "../../types"
import { play, position, sampleRate, seek, setListenGain, usePlayer } from "../player"
import { useStudio } from "../store"
import { trimOf, type Heard } from "./evenTakes"
import { loadSound } from "./loadSound"
import { compare, useProduce } from "./produceStore"

interface CompareState {
  /** Messwerte je Auftrag */
  results: Readonly<Record<string, Comparison>>
  /** Aufträge, die gerade gemessen werden oder darauf warten */
  measuring: readonly string[]
  failure: { jobId: string; error: unknown } | null
  /** Was beim Vergleichen gerade klingt, `null`: Es wird nicht verglichen. */
  heard: Heard | null
  /** Gleich laut ist gewünscht. */
  wanted: boolean
  /** Ausgleich in dB, `null`: Es wird nicht ausgeglichen. */
  trim: number | null
}
const EMPTY = { results: {}, measuring: [], failure: null, heard: null, trim: null } as const
export const useCompare = create<CompareState>()(() => ({ ...EMPTY, wanted: true }))
const { getState: get, setState: set } = useCompare

export const EVEN_HINTS = ["on", "off", "old", "measuring", "missing"] as const
/** Was der Hinweis zur Lautstärke sagt, `null`: Es wird nicht verglichen. */
export function evenHint({ heard, wanted, trim, measuring }: CompareState): (typeof EVEN_HINTS)[number] | null {
  if (!heard) return null
  if (!wanted) return "off"
  if (heard.job.template_gain_db == null) return "old"
  return trim !== null ? "on" : measuring.includes(heard.job.job_id) ? "measuring" : "missing"
}

/** Gerechnet wird beim Umschalten und nach dem Messen, nicht bei jeder Änderung: Sonst höbe der Ausgleich jeden Reglerzug wieder auf. */
function level(): void {
  const { heard, wanted, results } = get(), { song } = useStudio.getState()
  const trim = heard && wanted && song ? trimOf(song, useProduce.getState().jobs, results, heard) : null
  set({ trim })
  setListenGain(trim ?? 0)
}

const holds = (song: Song | null, { job, trackId }: Heard): boolean =>
  song?.id === job.song_id && (trackId === null || song.tracks.some((t) => t.id === trackId)) && hearOnly(song, trackId) === song

/** Schaltet auf die Fassung um, mit `sketch` auf die eigene Skizze. Die Stelle im Song bleibt. */
export function hear(job: ProduceJob, sketch = false): void {
  const id = takeTrack(useStudio.getState().song, job)
  if (!id) return
  const heard = { job, trackId: sketch ? null : id }
  compare(heard.trackId)
  const { song } = useStudio.getState()
  if (!song || !holds(song, heard)) return
  set({ heard })
  level()
  if (job.template_gain_db != null && !refused.has(job.job_id)) measure(job)
  if (sketch || usePlayer.getState().state !== "stopped") return
  const clock = tempoClock(song.tempo_map), now = clock.toSeconds(position())
  if (now < job.from_s || now >= job.from_s + (job.result?.duration ?? 0)) seek(Math.round(clock.toTicks(job.from_s)))
  void play()
}

export function endCompare(): void {
  if (!get().heard) return
  set({ heard: null })
  level()
}
export function wantEven(wanted: boolean): void {
  set({ wanted })
  level()
}

// --- Messen, eine Fassung nach der anderen ---

const stops = new Map<string, AbortController>()
/** Abgebrochen: Diese messen wir nicht noch einmal von selbst. */
const refused = new Set<string>()
let queue: Promise<void> = Promise.resolve()

export function measure(job: ProduceJob): void {
  const { job_id, result } = job
  if (!result || stops.has(job_id) || get().results[job_id]) return
  const stop = new AbortController()
  refused.delete(job_id)
  stops.set(job_id, stop)
  set({ measuring: [...stops.keys()], failure: null })
  const { projectId } = useStudio.getState()
  queue = queue.then(() => run(projectId, job, result.source_rel, stop))
}

async function run(projectId: string, job: ProduceJob, take: string, stop: AbortController): Promise<void> {
  const { job_id, template_rel } = job, { signal } = stop
  if (signal.aborted) return
  try {
    const rate = sampleRate() || 48_000
    const [a, b] = await Promise.all([template_rel, take].map((rel) => loadSound(projectId, rel, rate, signal)))
    const found = await compareSounds(a, b, signal)
    if (!signal.aborted) set(({ results }) => ({ results: { ...results, [job_id]: found } }))
  } catch (error) {
    if (!signal.aborted) set({ failure: { jobId: job_id, error } })
  }
  if (stops.get(job_id) !== stop) return
  stops.delete(job_id)
  set({ measuring: [...stops.keys()] })
  level()
}

export function cancelMeasure(jobId: string): void {
  refused.add(jobId)
  stops.get(jobId)?.abort()
  stops.delete(jobId)
  set({ measuring: [...stops.keys()] })
}

useStudio.subscribe(({ song, projectId }, before) => {
  if (projectId !== before.projectId) {
    for (const id of [...stops.keys()]) cancelMeasure(id)
    endCompare()
    set(EMPTY)
  }
  // Rückgängig, Solo oder Stumm von Hand: Dann klingt etwas anderes, und der Vergleich ist zu Ende.
  const { heard } = get()
  if (song !== before.song && heard && !holds(song, heard)) endCompare()
})
