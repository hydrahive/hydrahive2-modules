// Fertige Mikrofon-Aufnahmen: schneiden, hochladen, auf die Spur legen. Bis alles auf dem Server ist, bleibt das Band im
// Speicher: Scheitert etwas, geht es mit `retryTake` an derselben Stelle weiter. Jede Aufnahme gehört fest zu Projekt und Song.
import { putRecordingPart, tonstudioApi } from "../../api"
import { addMicClips, roundsOnTrack } from "../../edit/micTake"
import type { MicError } from "../../engine/micErrors"
import { tapeLimit, type Tape } from "../../engine/tape"
import { cutTake, type AudioTakeTime, type TakePiece } from "../../engine/takeAudio"
import { editSong } from "../blockActions"
import { discardOnFailure, finish, send } from "../export/upload"
import { useStudio } from "../store"
import { isPlain, useMic, type MicJob, type MicResult } from "./micState"

export interface MicTake {
  projectId: string
  songId: string
  trackId: string
  trackName: string
  tape: Tape
  time: AudioTakeTime
  /** Songstelle in Sekunden, an der ein Durchlauf im Loop beginnt */
  loopStart?: number
  /** Kommt, wenn das Band vollständig und das Mikrofon zu ist. Mit Fehler endete die Aufnahme von selbst. */
  ready: Promise<MicError | null>
}

interface Piece extends TakePiece {
  name: string
  duration: number
  /** Auf dem Server vollständig angekommen, nur die Antwort fehlt noch */
  sentAs?: string
  source_rel?: string
}
interface Job {
  id: number
  take: MicTake
  pieces: Piece[] | null
  ended: MicError | null
  clipped: boolean
  abort: AbortController
}

const jobs = new Map<number, Job>()
let nr = 0
/** Eine Aufnahme nach der anderen */
let queue: Promise<void> = Promise.resolve()

/** So laut ist auch bei Geräten mit 16 Bit der letzte Wert vor dem Abschneiden */
const FULL = 8_388_000

/** So viele Bytes darf das nächste Band noch belegen */
export const tapeRoom = (): number => tapeLimit() - [...jobs.values()].reduce((sum, { take }) => sum + take.tape.bytes, 0)

const show = (id: number, change: Partial<MicJob>) =>
  useMic.setState(({ jobs: all }) => ({ jobs: all.map((j) => (j.id === id ? { ...j, ...change } : j)) }))

function drop(id: number): void {
  jobs.delete(id)
  useMic.setState(({ jobs: all }) => ({ jobs: all.filter((j) => j.id !== id) }))
}

/** Übernimmt eine beendete Aufnahme. */
export function keepTake(take: MicTake): void {
  const id = ++nr
  jobs.set(id, { id, take, pieces: null, ended: null, clipped: false, abort: new AbortController() })
  useMic.setState(({ jobs: all }) => ({ jobs: [...all, { id, trackName: take.trackName, state: "uploading", share: 0, error: null }] }))
  enqueue(id)
}

export function retryTake(id: number): void {
  if (useMic.getState().jobs.find((j) => j.id === id)?.state !== "failed") return
  show(id, { state: "uploading", error: null })
  enqueue(id)
}

/** Vergisst das Band. Was davon schon in der Bibliothek liegt, bleibt dort. */
export function discardTake(id: number): void {
  jobs.get(id)?.abort.abort()
  drop(id)
}

function enqueue(id: number): void {
  queue = queue.then(async () => {
    const job = jobs.get(id)
    if (!job) return
    try {
      const result = await store(job)
      if (!jobs.has(id)) return
      drop(id)
      // Eine ungelesene Warnung verdrängt nur eine neue Warnung.
      useMic.setState((s) => (s.result && !isPlain(s.result) && isPlain(result) ? s : { result }))
    } catch (error) {
      show(id, { state: "failed", error })
    }
  })
}

async function store(job: Job): Promise<MicResult> {
  const { take, id } = job, { tape, trackName } = take
  if (!job.pieces) {
    job.ended = await take.ready
    const cut = cutTake(tape, take.time)
    job.pieces = cut.map((p, i) => ({ ...p, name: cut.length > 1 ? `${trackName} ${i + 1}`.trim() : trackName, duration: p.frames / tape.rate }))
  }
  const { pieces } = job
  const total = pieces.reduce((sum, p) => sum + p.frames, 0)
  let done = 0
  for (const piece of pieces) {
    piece.source_rel ??= await upload(job, piece, (frames) => show(id, { share: (done + frames) / total }))
    done += piece.frames
  }
  job.abort.signal.throwIfAborted()
  const placed = place(take, pieces)
  return {
    trackName, place: pieces.length === 0 ? "empty" : placed.size > 0 ? "track" : "library", kept: pieces.filter((p) => !placed.has(p.round)).map((p) => p.name),
    missing: pieces.reduce((sum, p) => sum + p.missing, 0) / tape.rate, clipped: job.clipped, ended: job.ended,
  }
}

/** Legt die Dateien in den Song, für den sie aufgenommen wurden, als einen Schritt. Liefert die Durchläufe, die jetzt dort liegen. */
function place({ projectId, songId, trackId, loopStart }: MicTake, pieces: readonly Piece[]): Set<number> {
  const before = useStudio.getState()
  if (pieces.length === 0 || before.projectId !== projectId || before.song?.id !== songId) return new Set()
  const rounds = roundsOnTrack(pieces, loopStart)
  const files = pieces.filter((p) => rounds.has(p.round)).map(({ source_rel, second, duration }) => ({ source_rel: source_rel!, second, duration }))
  if (!before.song.tracks.some((t) => t.id === trackId && t.kind === "audio")) return new Set()
  editSong("record", (song) => addMicClips(song, trackId, files))
  return useStudio.getState().song === before.song ? new Set() : rounds
}

/** Lädt ein Stück hoch und liefert, wo es liegt. */
async function upload(job: Job, piece: Piece, onFrames: (frames: number) => void): Promise<string> {
  const { take: { projectId, tape }, abort: { signal } } = job
  const ask = (id: string) => finish(() => tonstudioApi.finishRecording(projectId, id), signal)
  if (piece.sentAs) {
    try {
      return (await ask(piece.sentAs)).source_rel
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e
      piece.sentAs = undefined          // inzwischen verfallen: noch einmal von vorn
    }
  }
  signal.throwIfAborted()
  const { recording_id, part_bytes } = await tonstudioApi.createRecording(projectId, {
    name: piece.name, channels: tape.channels === 2 ? 2 : 1, sample_rate: tape.rate, frames: piece.frames })
  return discardOnFailure(projectId, recording_id, async (finishing) => {
    if (!(part_bytes > 0)) throw new Error("part_bytes")
    const { width } = tape, total = piece.frames * width
    for (let n = 0; n * part_bytes < total; n++) {
      const from = n * part_bytes, to = Math.min(total, from + part_bytes)
      // Die Grenzen eines Stücks dürfen mitten in einem Sample liegen.
      const first = Math.floor(from / width), sound = tape.read(piece.from + first, Math.ceil(to / width) - first)
      job.clipped ||= isClipped(sound)
      const data = sound.subarray(from - first * width, to - first * width)
      await send(() => putRecordingPart(projectId, recording_id, n, data, signal), signal)
      onFrames(to / width)
    }
    finishing()
    piece.sentAs = recording_id
    return (await ask(recording_id)).source_rel
  }, tonstudioApi.cancelRecording)
}

function isClipped(pcm: Uint8Array): boolean {
  for (let i = 0; i + 2 < pcm.length; i += 3) {
    const v = (pcm[i] | (pcm[i + 1] << 8) | (pcm[i + 2] << 16)) << 8 >> 8
    if (v >= FULL || v <= -FULL) return true
  }
  return false
}

// Das Band liegt nur hier: Wer die Seite verlässt, bevor alles oben ist, verliert es. Eine laufende Aufnahme hat store.ts davor
// schon beendet, sie steht dann auch in `jobs`.
if (typeof window !== "undefined") window.addEventListener("beforeunload", (e) => { if (jobs.size > 0) e.preventDefault() })
