// Mixdown: prüfen, rendern, anpassen, hochladen, umwandeln. Die Oberfläche braucht nur diese Datei. Anders als beim
// Produzieren rechnet der Browser: Geht die Seite zu, ist ein laufender Export weg.
import { create } from "zustand"
import { exportUrl, tonstudioApi } from "../../api"
import { DYNAMICS } from "../../edit/dynamicsModel"
import { EngineError } from "../../engine/errors"
import { asMixed, limiterDelay, toTarget, type Levels, type Mastered } from "../../engine/master"
import { renderOffline } from "../../engine/offline"
import { decodedLimit, decoder, type MissingSource } from "../../engine/samples"
import type { ExportFile, ExportOrder, Song } from "../../types"
import { bankLoader, sampleRate, usePlayer } from "../player"
import type { Loop } from "../../engine/timeline"
import { samplesFor } from "../samples"
import { useStudio } from "../store"
import { exportRange, framesOf, leanSong, type ExportRange } from "./range"
import { upload } from "./upload"

export interface ExportOptions extends Pick<ExportOrder, "name" | "format" | "bits" | "bitrate" | "sample_rate"> {
  /** Ganzer Song mit Ausklang oder genau der Loop-Bereich */
  range: "song" | "loop"
  /** „wie im Mischpult“ oder „auf Zielwert bringen“ (`master.loudness_lufs`) */
  loudness: "mixer" | "target"
}

/** Was bestellt ist. Es bleibt stehen, bis das Ergebnis weggeklickt ist: Der Dialog darf dazwischen zu sein. */
export interface Asked {
  options: ExportOptions
  songId: string | undefined
  loop: Loop | null
}

/** Was in der Datei steht, bekannt ab dem Hochladen */
export interface ExportReport extends Levels {
  /** Sekunden */
  duration: number
  gainDb: number
  limited: boolean
  /** Zielwert in LUFS, `null` bei „wie im Mischpult“ */
  target: number | null
  /** Abstand zum Ziel in LU, negativ ist leiser. `null` ohne Ziel oder ohne messbare Lautheit */
  offBy: number | null
  /** `clipped`: Werte über 0 dB, die Datei schneidet sie ab. `between`: nur zwischen den Werten, das kann bei MP3 und am Lautsprecher verzerren. */
  over: "clipped" | "between" | null
}

export type ExportStep = "check" | "render" | "adjust" | "upload" | "convert" | "done"
/** `missing`: Dateien fehlen, siehe `missing`. `too_long`: so viel Klang passt auf diesem Gerät nicht in den Speicher. */
export type ExportProblem = "no_song" | "empty" | "no_loop" | "missing" | "too_long" | "silent"
export class ExportError extends Error {
  readonly code: ExportProblem
  constructor(code: ExportProblem) {
    super(code)
    this.code = code
  }
}

interface ExportState {
  projectId: string
  step: ExportStep | null
  /** Fortschritt von `render` und `upload`, 0 bis 1 */
  share: number
  /** `ExportError`, `EngineError` oder ein Fehler des Servers. Der Schritt ist dann `null`. */
  error: unknown
  missing: MissingSource[]
  asked: Asked | null
  report: ExportReport | null
  /** Ergebnis bei `done` */
  file: ExportFile | null
  /** Alle Dateien des Projekts, neueste zuerst */
  files: ExportFile[]
}
const IDLE = { step: null, share: 0, error: null, missing: [] as MissingSource[], asked: null, report: null, file: null }
export const useExport = create<ExportState>()(() => ({ ...IDLE, projectId: "", files: [] }))
const set = useExport.setState
const here = (projectId: string) => useExport.getState().projectId === projectId

/** Leiser ist nur Stille: Alles stumm, oder im Loop steht nichts. */
const SILENT_DB = -80

let running: AbortController | null = null

/** Holt die Dateien des Projekts. Ein Export des vorigen Projekts bricht dabei ab. */
export async function openExport(projectId: string): Promise<void> {
  enter(projectId)
  const files = await tonstudioApi.exports(projectId)
  if (here(projectId)) set({ files })
}

function enter(projectId: string): void {
  if (here(projectId)) return
  cancelExport()
  set({ ...IDLE, projectId, files: [] })
}

/** Bricht ab, auch auf dem Server. Danach ist sofort ein neuer Export möglich. */
export function cancelExport(): void {
  running?.abort()
  running = null
  set(IDLE)
}

export async function removeExport(id: string): Promise<void> {
  const { projectId } = useExport.getState()
  await tonstudioApi.deleteExport(projectId, id)
  if (here(projectId)) set((s) => ({ files: s.files.filter((f) => f.export_id !== id) }))
}

export const downloadUrl = (id: string): string => exportUrl(useExport.getState().projectId, id)

/** Es zählt der Song, wie er jetzt in `useStudio` steht: ohne Klick, ohne den Mix, der beim Vergleichen nur zu hören ist. */
export const startExport = (options: ExportOptions): Promise<void> =>
  begin({ options, songId: useStudio.getState().song?.id, loop: usePlayer.getState().loop }, false)

/** Antwort auf die Rückfrage: genau dieselbe Bestellung, nur ohne die fehlenden Dateien. Zu große gehen nie, sonst fehlte etwas, das es gibt. */
export async function exportAnyway(): Promise<void> {
  const { asked } = useExport.getState()
  if (asked) await begin(asked, true)
}

// Die Rückfrage gilt dem Song, für den sie kam. Ein anderer hätte andere Lücken.
useStudio.subscribe(({ song }) => {
  const { asked, error } = useExport.getState()
  if (error instanceof ExportError && error.code === "missing" && asked?.songId !== song?.id) set(IDLE)
})

async function begin(asked: Asked, despiteMissing: boolean): Promise<void> {
  const { song, projectId } = useStudio.getState()
  if (running) return
  enter(projectId)
  const job = running = new AbortController()
  // Nach einem Abbruch darf dieser Lauf nichts mehr melden.
  const tell = (state: Partial<ExportState>) => { if (running === job) set(state) }
  set({ ...IDLE, step: "check", asked })
  try {
    if (!song) throw new ExportError("no_song")
    const file = await run(song, projectId, asked, despiteMissing, job.signal, tell)
    tell({ step: "done", share: 1, file, files: [file, ...useExport.getState().files.filter((f) => f.export_id !== file.export_id)] })
  } catch (error) {
    tell({ step: null, error })
  } finally {
    if (running === job) running = null
  }
}

async function run(
  song: Song, projectId: string, { options, loop }: Asked, despiteMissing: boolean, signal: AbortSignal, tell: (state: Partial<ExportState>) => void,
): Promise<ExportFile> {
  const { name, format, bits, bitrate, sample_rate: rate } = options
  if (options.range === "loop" && !loop) throw new ExportError("no_loop")
  const range = exportRange(song, options.range === "loop" ? loop : null)
  if (!range) throw new ExportError("empty")
  const target = options.loudness === "target" ? song.master.loudness_lufs : null
  if (tooLong(range, rate)) throw new ExportError("too_long")

  const sides = await play(song, projectId, range, rate, despiteMissing, signal, tell)
  const frames = sides[0].length

  tell({ step: "adjust", share: 0 })
  const master = target === null ? await asMixed(sides, rate, signal)
    : await toTarget(sides, rate, target, song.master.limiter?.release_ms ?? DYNAMICS.limiter.release_ms[2], signal)
  if (master.levels.peakDb < SILENT_DB) throw new ExportError("silent")

  tell({ step: "upload", share: 0, report: reportOf(master, target, frames / rate) })
  return upload({
    projectId, order: { song_id: song.id, name, format, bits, bitrate, sample_rate: rate, frames }, sides: master.sides, factor: master.factor, signal,
    onShare: (share) => tell({ share }), onConvert: () => tell({ step: "convert" }),
  })
}

/** Dateien laden und rendern. Eigene Funktion, damit der Vorrat an Dateien danach frei wird. */
async function play(
  song: Song, projectId: string, range: ExportRange, rate: number, despiteMissing: boolean, signal: AbortSignal, tell: (state: Partial<ExportState>) => void,
): Promise<Float32Array[]> {
  const lean = leanSong(song, range)
  const live = sampleRate() || 48_000
  const samples = samplesFor(projectId, live).fork(lean, rate === live ? undefined : decoder(rate))
  const missing = await samples.missing(lean)
  signal.throwIfAborted()
  tell({ missing })
  const large = missing.find((m) => m.error instanceof EngineError && m.error.code === "sample_too_large")
  if (large) throw large.error
  if (missing.length > 0 && !despiteMissing) throw new ExportError("missing")

  tell({ step: "render", share: 0 })
  // Der Limiter der Summe gibt alles etwas später aus. Ein Loop begänne sonst mit einer Lücke und verlöre sein Ende.
  const late = song.master.limiter?.on ? limiterDelay(rate) : 0
  const sound = await renderOffline(lean, { from: range.from, to: range.to + late / rate, sampleRate: rate, end: range.end }, bankLoader(projectId), (share) => tell({ share }), samples, signal)
  const sides = [0, 1].map((side) => sound.getChannelData(side).subarray(late))
  const frames = framesOf(sides, range, rate)
  return sides.map((side) => side.subarray(0, frames))
}

/**
 * Stereo braucht 8 Byte je Wert, Rendern hält das kurz doppelt, der Limiter vierfach. Mit dieser Regel bleibt ein Export samt
 * Dateien unter dem Dreifachen der Grenze, also unter drei Achteln des Speichers: 5:49 Minuten auf dem schwächsten Gerät, 23 ab 8 GB.
 */
export const tooLong = ({ from, to }: ExportRange, rate: number, limit = decodedLimit()): boolean => (to - from) * rate * 8 * 2 > limit

export function reportOf({ levels, gainDb, limited }: Mastered, target: number | null, duration: number): ExportReport {
  const offBy = target !== null && Number.isFinite(levels.loudness) ? levels.loudness - target : null
  return { ...levels, duration, gainDb, limited, target, offBy, over: levels.peakDb > 0 ? "clipped" : levels.truePeakDb > 0 ? "between" : null }
}
