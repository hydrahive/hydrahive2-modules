// Was eine Audiospur spielt, als Stücke für den FrozenPlayer: Clips aus dem Song und Loops von Launchpad-Plätzen. Reine
// Rechnung. Clips stehen in Sekunden, die Umschaltstellen und Takte der Loops in Ticks.
import { barAt, barStart } from "../core/bars"
import { PPQ, type TempoClock } from "../core/time"
import { lengthOf, SEAM_S, tempoOf } from "../edit/clipTime"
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
/** Gedehnter Klang eines Clips mit eigenem Tempo. Er beginnt an der Stelle `from` der Datei. */
export interface StretchedSound {
  buffer: AudioBuffer
  from: number
}
export type StretchedOf = (clip: Clip) => StretchedSound | undefined
const NOT_YET: StretchedOf = () => undefined
type Piece = FrozenPiece & { offset: number; length: number }
const TINY = 1e-6

const near = (a: number, b: number) => Math.abs(a - b) <= SEAM_S
/** Gehören beide Stücke zu derselben Stelle im Klang? */
const inStep = (a: Piece, b: Piece) => a.buffer === b.buffer && near(a.offset - a.at, b.offset - b.at)

/**
 * Teile, die sich nahtlos fortsetzen, spielen als ein Stück: Ein geteilter Clip klingt genau wie der ungeteilte. Ist an der Naht
 * eine Blende oder eine andere Lautstärke, geht das eine kurz in das andere über. Ein Clip mit eigenem Tempo spielt seinen
 * gedehnten Klang und bleibt still, bis es den gibt.
 */
export function clipPieces(clips: readonly Clip[], buffer: Buffers, stretched: StretchedOf = NOT_YET): Piece[] {
  const out: Piece[] = []
  for (const c of [...clips].sort((a, b) => a.t_start - b.t_start)) {
    const own = c.tempo === undefined ? undefined : stretched(c)
    const sound = c.tempo === undefined ? buffer(c.source_rel) : own?.buffer
    const offset = own ? (c.src_start - own.from) / tempoOf(c) : c.src_start
    const length = own ? Math.min(lengthOf(c), own.buffer.duration - offset) : Math.min(c.src_end, sound?.duration ?? 0) - c.src_start
    if (!sound || length <= 0) continue
    const fade = (c.fade_in > 0 || c.fade_out > 0) && { from: c.t_start, to: c.t_start + length, fadeIn: c.fade_in, fadeOut: c.fade_out }
    const piece: Piece = { at: c.t_start, buffer: sound, offset, length, gain: dbToGain(c.gain_db), ...(fade && { fade }) }
    const left = out.findIndex((p) => inStep(p, piece) && near(p.at + p.length, piece.at))
    const before = out[left] as Piece | undefined
    const fadeIn = before?.fade?.fadeIn ?? 0
    if (before && before.gain === piece.gain && !before.fade?.fadeOut && c.fade_in === 0 && fadeIn <= before.length && c.fade_out <= length) {
      const whole = before.length + length
      const both = (fadeIn > 0 || c.fade_out > 0) && { fade: { ...before.fade, from: before.at, to: before.at + whole, fadeIn, fadeOut: c.fade_out } }
      out[left] = { ...before, length: whole, ...both }
      continue
    }
    out.push(before ? { ...piece, soft: true } : piece)
    crossfade(out, out.length - 1)
  }
  return out
}

/** Verschiedene Klänge addieren sich anders als derselbe: Nur sie brauchen gebogene Blenden, sonst gäbe es in der Mitte ein Loch. */
function crossfade(out: Piece[], right: number): void {
  const b = out[right]
  const left = out.findIndex((a, i) => i !== right && !inStep(a, b) && near(a.at + a.length - b.at, a.fade?.fadeOut || -1) && near(a.at + a.length - b.at, b.fade?.fadeIn || -1))
  if (left < 0) return
  out[left] = { ...out[left], fade: { ...out[left].fade!, powerOut: true } }
  out[right] = { ...b, fade: { ...b.fade!, powerIn: true } }
}

export function lanePieces({ spans, window }: AudioLane, song: Song, clock: TempoClock, clips: readonly Clip[], buffer: Buffers, stretched?: StretchedOf): Piece[] {
  const whole = clipPieces(clips, buffer, stretched)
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
