// Was eine Audiospur spielt, als Stücke für den FrozenPlayer: Clips aus dem Song und Loops von Launchpad-Plätzen. Reine
// Rechnung. Clips stehen in Sekunden, die Umschaltstellen und Takte der Loops in Ticks.
import { barAt, barStart } from "../core/bars"
import { PPQ, type TempoClock } from "../core/time"
import { LOOP_STRETCH } from "../edit/loops"
import type { AudioLoop, AudioTrack, Clip, Song, TempoPoint } from "../types"
import type { FrozenPiece } from "./freeze"
import { dbToGain } from "./strip"
import type { Loop } from "./timeline"

/** Von `from` bis `to` (Ticks) klingt der Loop, `null`: die Clips der Spur. Bei `origin` begann er von vorn. */
export interface LaneSpan {
  from: number
  to: number
  origin: number
  loop: AudioLoop | null
}
/** Live-Umschalten auf einer Audiospur (studio/liveAudio.ts). Loops werden nur im Ausschnitt `window` ausgeschrieben. */
export interface AudioLane {
  spans: readonly LaneSpan[]
  window: Loop
}
/** Nur in der Wiedergabe, nie im gespeicherten Song */
export type LiveAudioTrack = AudioTrack & { lane?: AudioLane }

type Buffers = (source: string) => AudioBuffer | undefined
type Piece = FrozenPiece & { offset: number; length: number }
const TINY = 1e-6

export function clipPieces(clips: readonly Clip[], buffer: Buffers): Piece[] {
  return clips.flatMap((c) => {
    const sound = buffer(c.source_rel)
    const length = Math.min(c.src_end, sound?.duration ?? 0) - c.src_start
    if (!sound || length <= 0) return []
    const fade = (c.fade_in > 0 || c.fade_out > 0) && { from: c.t_start, to: c.t_start + length, fadeIn: c.fade_in, fadeOut: c.fade_out }
    return [{ at: c.t_start, buffer: sound, offset: c.src_start, length, gain: dbToGain(c.gain_db), ...(fade && { fade }) }]
  })
}

export function lanePieces({ spans, window }: AudioLane, song: Song, clock: TempoClock, clips: readonly Clip[], buffer: Buffers): Piece[] {
  const whole = clipPieces(clips, buffer)
  return spans.flatMap((span) => {
    const [from, to] = [clock.toSeconds(span.from), span.to === Infinity ? Infinity : clock.toSeconds(span.to)]
    return (span.loop ? repeats(span, span.loop, window, song, clock, buffer) : whole).flatMap((p) => crop(p, from, to))
  })
}

/** Der Teil zwischen zwei Songstellen in Sekunden. Vorn angeschnitten blendet er kurz ein. */
function crop(piece: Piece, from: number, to: number): Piece[] {
  const start = Math.max(piece.at, from)
  const end = Math.min(piece.at + piece.length, to)
  if (end - start < TINY) return []
  if (start === piece.at && end === piece.at + piece.length) return [piece]
  return [{ ...piece, at: start, offset: piece.offset + (start - piece.at) * (piece.rate ?? 1), length: end - start, soft: piece.soft || start > piece.at + TINY }]
}

/** Alle Durchläufe, die in den Ausschnitt reichen. Gezählt wird in Takten ab `origin`, auch über Taktwechsel. */
function repeats({ from, to, origin }: LaneSpan, loop: AudioLoop, window: Loop, song: Song, clock: TempoClock, buffer: Buffers): Piece[] {
  const sound = buffer(loop.source_rel)
  const length = Math.min(loop.end_s ?? Infinity, sound?.duration ?? 0) - loop.start_s
  if (!sound || length <= 0) return []
  const map = song.signature_map
  const { bar, start } = barAt(map, origin)
  const begin = (round: number) => barStart(map, bar + round * loop.bars) + origin - start
  const [low, high] = [Math.max(from, window.from), Math.min(to, window.to)]
  const out: Piece[] = []
  for (let round = Math.max(0, Math.floor((barAt(map, low).bar - bar) / loop.bars) - 1); begin(round) < high; round++) {
    if (begin(round + 1) > low) out.push(...onePass(begin(round), begin(round + 1), { buffer: sound, offset: loop.start_s, length, gain: dbToGain(loop.gain_db) }, song.tempo_map, clock))
  }
  return out
}

/**
 * Ein Durchlauf von Tick `a` bis `b`. Er spielt so schnell, dass er die Takte füllt. Wechselt darin das Tempo, geht der Loop
 * mit. Passt seine Länge zu schlecht, behält er sein eigenes Tempo und endet spätestens mit den Takten.
 */
function onePass(a: number, b: number, source: Omit<Piece, "at">, tempo: readonly TempoPoint[], clock: TempoClock): Piece[] {
  const seconds = clock.toSeconds(b) - clock.toSeconds(a)
  if (Math.abs(source.length / seconds - 1) > LOOP_STRETCH + TINY) return [{ ...source, at: clock.toSeconds(a), length: Math.min(source.length, seconds) }]
  const cuts = [a, ...tempoCuts(tempo, a, b), b]
  return cuts.slice(1).map((end, i) => {
    const at = clock.toSeconds(cuts[i])
    const length = clock.toSeconds(end) - at
    const part = source.length / (b - a)
    return { ...source, at, length, offset: source.offset + (cuts[i] - a) * part, rate: ((end - cuts[i]) * part) / length, soft: i > 0 }
  })
}

/** Stellen zwischen `a` und `b`, an denen sich das Tempo ändert, auf einer Rampe jede Viertelnote */
function tempoCuts(tempo: readonly TempoPoint[], a: number, b: number): number[] {
  const out: number[] = []
  tempo.forEach((point, i) => {
    const next = tempo[i + 1]?.tick ?? Infinity
    if (point.tick > a && point.tick < b) out.push(point.tick)
    if (!point.ramp || next === Infinity) return
    for (let tick = point.tick + PPQ * Math.max(1, Math.floor((a - point.tick) / PPQ) + 1); tick < Math.min(next, b); tick += PPQ) out.push(tick)
  })
  return out
}
