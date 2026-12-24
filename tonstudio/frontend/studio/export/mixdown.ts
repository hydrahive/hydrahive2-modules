// Der Mix im Browser: Bereich prüfen, Dateien laden, rendern, auf die Lautheit bringen. Für den einzelnen Export und das Paket.
import { DYNAMICS } from "../../edit/dynamicsModel"
import { EngineError } from "../../engine/errors"
import { asMixed, limiterDelay, toTarget, type Mastered } from "../../engine/master"
import { renderOffline } from "../../engine/offline"
import { decodedLimit, decoder, type SampleStore } from "../../engine/samples"
import type { Song } from "../../types"
import { bankLoader, sampleRate } from "../player"
import { samplesFor } from "../samples"
import { ExportError, type ExportReport, type Job } from "./job"
import { exportRange, framesOf, leanSong, type ExportRange } from "./range"

/** Leiser ist nur Stille: Alles stumm, oder im Loop steht nichts. */
const SILENT_DB = -80

export function rangeFor({ song, options, loop }: Job): ExportRange {
  if (options.range === "loop" && !loop) throw new ExportError("no_loop")
  const range = exportRange(song, options.range === "loop" ? loop : null)
  if (!range) throw new ExportError("empty")
  if (tooLong(range, options.sample_rate)) throw new ExportError("too_long")
  return range
}

/** Der Song nur mit dem, was im Bereich zu hören ist, und die geladenen Dateien dazu. Wer sie behält, hält sie im Speicher. */
export interface Loaded {
  lean: Song
  samples: SampleStore
}

export async function loadFiles({ song, projectId, options, despiteMissing, signal, tell }: Job, range: ExportRange): Promise<Loaded> {
  const rate = options.sample_rate, lean = leanSong(song, range)
  const live = sampleRate() || 48_000
  const samples = samplesFor(projectId, live).fork(lean, rate === live ? undefined : decoder(rate))
  const missing = await samples.missing(lean)
  signal.throwIfAborted()
  tell({ missing })
  const large = missing.find((m) => m.error instanceof EngineError && m.error.code === "sample_too_large")
  if (large) throw large.error
  if (missing.length > 0 && !despiteMissing) throw new ExportError("missing")
  return { lean, samples }
}

/** Links und rechts, so lang, wie sie in die Datei kommen */
export async function renderMix({ song, projectId, options, signal, tell }: Job, range: ExportRange, { lean, samples }: Loaded): Promise<Float32Array[]> {
  const rate = options.sample_rate
  tell({ step: "render", share: 0 })
  // Der Limiter der Summe gibt alles etwas später aus. Ein Loop begänne sonst mit einer Lücke und verlöre sein Ende.
  const late = song.master.limiter?.on ? limiterDelay(rate) : 0
  const sound = await renderOffline(lean, { from: range.from, to: range.to + late / rate, sampleRate: rate, end: range.end }, bankLoader(projectId), (share) => tell({ share }), samples, signal)
  const sides = [0, 1].map((side) => sound.getChannelData(side).subarray(late))
  const frames = framesOf(sides, range, rate)
  return sides.map((side) => side.subarray(0, frames))
}

export async function adjust({ song, options, signal, tell }: Job, sides: Float32Array[]): Promise<{ master: Mastered; report: ExportReport }> {
  const rate = options.sample_rate, target = options.loudness === "target" ? song.master.loudness_lufs : null
  tell({ step: "adjust", share: 0 })
  const master = target === null ? await asMixed(sides, rate, signal)
    : await toTarget(sides, rate, target, song.master.limiter?.release_ms ?? DYNAMICS.limiter.release_ms[2], signal)
  if (master.levels.peakDb < SILENT_DB) throw new ExportError("silent")
  return { master, report: reportOf(master, target, sides[0].length / rate) }
}

/**
 * Stereo braucht 8 Byte je Wert, Rendern hält das kurz doppelt, der Limiter vierfach. Mit dieser Regel bleibt ein Export samt
 * Dateien unter dem Dreifachen der Grenze, also unter drei Achteln des Speichers: 5:49 Minuten auf dem schwächsten Gerät, 23 ab 8 GB.
 */
export const tooLong = ({ from, to }: ExportRange, rate: number, limit = decodedLimit()): boolean => (to - from) * rate * 8 * 2 > limit

function reportOf({ levels, gainDb, limited }: Mastered, target: number | null, duration: number): ExportReport {
  const offBy = target !== null && Number.isFinite(levels.loudness) ? levels.loudness - target : null
  return { ...levels, duration, gainDb, limited, target, offBy, over: levels.peakDb > 0 ? "clipped" : levels.truePeakDb > 0 ? "between" : null }
}
