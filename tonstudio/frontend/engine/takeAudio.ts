// Aufnahme vom Mikrofon → Stücke mit Songstelle. Reine Rechnung: Das Zeitprotokoll (core/spanLog.ts) sagt, welche Songstelle
// wann geplant war, das Band (tape.ts), wann welches Sample ankam. Dazwischen liegt der Weg über Lautsprecher und Mikrofon.
import { MAX_RECORDING_BYTES } from "../core/recording"
import { cutSpans } from "../core/spanLog"
import type { TempoClock } from "../core/time"
import type { Gap } from "./tape"
import { convert, secondIn, type Span } from "./timeline"

/** Längste Datei. Der Server nimmt etwas mehr. In Stereo oder mit hoher Rate ist sie kürzer, siehe `MAX_RECORDING_BYTES`. */
export const MAX_FILE_S = 300
/** Kürzere Reste, etwa ein Stopp gleich nach dem Loop-Sprung, sind keine Aufnahme. */
export const MIN_PIECE_S = 0.05

export interface Latency {
  /** `AudioContext.baseLatency` und `outputLatency`. Safari kennt die zweite nicht. */
  base?: number
  output?: number
  /** Gemeldete Latenz der Mikrofon-Spur */
  input?: number
  /** Einstellbarer Ausgleich in Millisekunden, positiv: Die Aufnahme kommt noch später an */
  adjustMs?: number
}

/** So viele Sekunden nach dem Planen kommt an, was jemand genau dazu spielt */
export function takeDelay({ base, output, input, adjustMs }: Latency): number {
  const known = (value?: number) => (value !== undefined && Number.isFinite(value) && value > 0 ? value : 0)
  return known(base) + known(output) + known(input) + (adjustMs || 0) / 1000
}

/** Was vom Band gebraucht wird. `Tape` passt. */
export interface TapeFacts {
  rate: number
  /** Bytes je Sample über alle Kanäle */
  width: number
  startFrame: number | null
  frames: number
  gaps: readonly Gap[]
}

export interface AudioTakeTime {
  /** Protokoll der Zeitachse. Der Vorzähler steht nicht darin und fällt deshalb weg. */
  spans: readonly Span[]
  /** Uhrzeit, zu der die Aufnahme beginnt und endet, wie der Mensch sie hörte (`heardAt`) */
  start: number
  end: number
  /** Tempo des Songs, in den die Aufnahme kommt */
  clock: TempoClock
  /** Ein- und Ausstieg in Ticks */
  range?: { from: number; to: number }
  /** Anfang des Loops in Ticks. Lief die Aufnahme schon davor und sprang dann zurück, ist der Anlauf ein eigenes Stück: Ihn überspielt der Loop nicht. */
  loopFrom?: number
  /** Siehe `takeDelay`, in Sekunden */
  delay: number
}

/** Eine Datei: `frames` Samples ab `from` auf dem Band */
export interface TakePiece {
  /** Ab 0. Eine neue beginnt am Loop-Sprung oder wenn jemand im Lauf springt. */
  round: number
  /** Songstelle des ersten Samples in Sekunden */
  second: number
  from: number
  frames: number
  /** So viele Samples davon fehlten und sind Stille */
  missing: number
}

interface Stretch {
  round: number
  /** Uhrzeit */
  at: number
  until: number
  second: number
}

/** Teilt den Abschnitt, der vor dem Loop begann, an dessen Anfang. Nur wenn danach wirklich dorthin gesprungen wurde. */
function splitRunUp(spans: readonly Span[], loopFrom?: number): (Span & { fresh?: true })[] {
  if (loopFrom === undefined) return [...spans]
  return spans.flatMap((span, i) => {
    const second = span.clock.toSeconds(loopFrom), at = span.at + second - span.second
    const returns = spans.slice(i + 1).some((s) => s.jump && Math.abs(s.clock.toTicks(s.second) - loopFrom) < 1.5)
    return returns && at > span.at + 1e-6 && at < span.until - 1e-6 ? [{ ...span, until: at }, { ...span, at, second, jump: false, fresh: true as const }] : [span]
  })
}

/** Abschnitte ohne Bruch. Ein anderes Tempo im Lauf teilt, wenn danach andere Songstellen dran sind als ohne den Wechsel. */
function stretchesOf({ spans, start, end, clock, range, loopFrom }: AudioTakeTime): Stretch[] {
  const cut = splitRunUp(cutSpans(spans, start, end), loopFrom)
  const out: Stretch[] = []
  let round = 0
  let before: Span | null = null
  for (const span of cut) {
    if (before) {
      const goesOn = !span.jump && !span.fresh && span.at - before.until < 1e-6
        && Math.abs(before.clock.toTicks(secondIn(before, before.until)) - span.clock.toTicks(span.second)) < 1.5
      if (!goesOn) round++
    }
    before = span
    const timeOf = (tick: number) => span.at + span.clock.toSeconds(tick) - span.second
    const at = range ? Math.max(span.at, timeOf(range.from)) : span.at
    const until = range ? Math.min(span.until, timeOf(range.to)) : span.until
    if (until <= at) continue
    const second = convert(secondIn(span, at), span.clock, clock)
    const last = out[out.length - 1]
    if (last?.round === round && at - last.until < 1e-6 && Math.abs(last.second + last.until - last.at - second) < 1e-3) last.until = until
    else out.push({ round, at, until, second })
  }
  return out
}

/** Schneidet das Band in Stücke: je Runde eines, lange in gleich große Dateien, die nahtlos aneinander passen. */
export function cutTake({ rate, width, startFrame, frames, gaps }: TapeFacts, time: AudioTakeTime): TakePiece[] {
  if (startFrame === null) return []
  const most = Math.min(MAX_FILE_S * rate, Math.floor(MAX_RECORDING_BYTES / width))
  const pieces: TakePiece[] = []
  const rounds: number[] = []
  const onTape = (at: number) => Math.min(frames, Math.max(0, Math.round((at + time.delay) * rate) - startFrame))
  for (const { round, at, until, second } of stretchesOf(time)) {
    const first = onTape(at), length = onTape(until) - first
    if (length < MIN_PIECE_S * rate) continue
    if (!rounds.includes(round)) rounds.push(round)
    const files = Math.ceil(length / most)
    for (let i = 0; i < files; i++) {
      const from = first + Math.floor((length * i) / files), to = first + Math.floor((length * (i + 1)) / files)
      const missing = gaps.reduce((sum, g) => sum + Math.max(0, Math.min(to, g.from + g.frames) - Math.max(from, g.from)), 0)
      pieces.push({ round: rounds.length - 1, second: second + (from + startFrame) / rate - time.delay - at, from, frames: to - from, missing })
    }
  }
  return pieces
}
