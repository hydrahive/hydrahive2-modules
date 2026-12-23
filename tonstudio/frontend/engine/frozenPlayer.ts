// Spielt eingefrorene Spuren: fertiger Klang statt Synthesizer, vor dem Kanalzug der Spur. Folgt derselben Zeitachse wie
// der Ablaufplaner und plant wie dieser nur ein kurzes Stück voraus.
import { pieceSeconds, type FrozenPiece, type FrozenSound } from "./freeze"
import type { Span, Timeline } from "./timeline"
import type { StudioEngine } from "./types"

/** Überblendung, wo ein Klang mitten im Ton beginnt oder endet. Sonst knackt es. */
const FADE_S = 0.003
/** Größter Versatz einer Spur, so weit zurück können Abschnitte noch klingen */
const MAX_DELAY_S = 1

interface Voice {
  sound: FrozenSound
  piece: FrozenPiece
  span: Span
  source: AudioBufferSourceNode
  envelope: GainNode
  start: number
  /** Uhrzeit, zu der sie ausgeblendet wird, sonst klingt sie bis zum Ende des Stücks */
  stop: number
}

export class FrozenPlayer {
  /** Klang je Spur und die Uhrzeit, ab der er spielt */
  private sounds = new Map<string, { sound: FrozenSound; since: number }>()
  private readonly voices = new Set<Voice>()
  private readonly ctx: BaseAudioContext
  private readonly engine: Pick<StudioEngine, "input">

  constructor(ctx: BaseAudioContext, engine: Pick<StudioEngine, "input">) {
    this.ctx = ctx
    this.engine = engine
  }

  has(trackId: string): boolean {
    return this.sounds.has(trackId)
  }

  /** Neue Klänge setzen zur Uhrzeit `at` ein, weggefallene enden dort. `false`: Es bleibt alles, wie es ist. */
  set(sounds: readonly FrozenSound[], at: number): boolean {
    const next = new Map(sounds.map((sound) => {
      const old = this.sounds.get(sound.trackId)
      return [sound.trackId, old?.sound === sound ? old : { sound, since: at }] as const
    }))
    const same = next.size === this.sounds.size && [...next].every(([id, entry]) => this.sounds.get(id) === entry)
    this.sounds = next
    for (const v of this.voices) if (next.get(v.sound.trackId)?.sound !== v.sound) this.end(v, at)
    return !same
  }

  /** Startet alles, was vor der Uhrzeit `limit` beginnt. */
  plan(line: Timeline, limit: number): void {
    const now = this.ctx.currentTime
    for (const v of this.voices) this.end(v, line.has(v.span) ? this.until(line, v.span, v.sound.delay) : now)
    for (const { sound, since } of this.sounds.values()) {
      const target = this.engine.input(sound.trackId)
      if (!target) continue
      const { delay } = sound
      for (let time = now - MAX_DELAY_S; ;) {
        const span = line.spanAt(time)
        const from = Math.max(line.start, since, span.at + (span.jump ? delay : 0))
        const until = this.until(line, span, delay)
        for (const piece of sound.pieces) {
          const at = span.at + (piece.at - span.second)
          const start = Math.max(from, at)
          if (start >= Math.min(limit, until) || until <= now || at + pieceSeconds(piece) <= Math.max(start, now)) continue
          // Ein Clip endet oft vor seiner Datei. Zählte hier nur `until`, begänne er bei jedem Planen noch einmal.
          const stop = piece.length === undefined ? until : Math.min(until, at + piece.length)
          if (![...this.voices].some((v) => v.span === span && v.piece === piece && v.stop >= stop)) this.start(sound, piece, span, target, at, start, stop)
        }
        if (span.until >= limit - Math.min(0, delay)) break
        time = span.until
      }
    }
  }

  /** Sofort still, auch was erst geplant ist */
  stop(): void {
    for (const v of this.voices) this.end(v, this.ctx.currentTime)
    this.voices.clear()
  }

  /** Am Loop-Punkt gilt der Versatz der Spur, bei neuem Tempo oder Loop im Lauf geht es ohne Versatz weiter. */
  private until(line: Timeline, span: Span, delay: number): number {
    return span.until === Infinity ? Infinity : span.until + (line.spanAt(span.until).jump ? delay : 0)
  }

  /** `at`: Uhrzeit, zu der das Stück von vorn begänne */
  private start(sound: FrozenSound, piece: FrozenPiece, span: Span, target: AudioNode, at: number, wanted: number, until: number): void {
    // Verspätet (die Seite stand still): an der richtigen Stelle einsteigen statt das Ganze zu verschieben
    const start = Math.max(wanted, this.ctx.currentTime)
    const inside = start - at
    const full = piece.gain ?? 1
    const source = new AudioBufferSourceNode(this.ctx, { buffer: piece.buffer })
    const envelope = new GainNode(this.ctx, { gain: inside > 0 ? 0 : full })
    if (inside > 0) {
      envelope.gain.setValueAtTime(0, start)
      envelope.gain.linearRampToValueAtTime(full, start + FADE_S)
    }
    source.connect(envelope).connect(target)
    source.start(start, Math.max(0, inside) + (piece.offset ?? 0))
    const voice: Voice = { sound, piece, span, source, envelope, start, stop: Infinity }
    this.voices.add(voice)
    source.onended = () => {
      envelope.disconnect()
      this.voices.delete(voice)
    }
    this.end(voice, until)
  }

  /** Blendet zur Uhrzeit `at` aus. Ein früheres Ende bleibt. */
  private end(v: Voice, at: number): void {
    if (at >= v.stop) return
    v.stop = at
    const time = Math.max(at, this.ctx.currentTime)
    const { gain } = v.envelope
    if (time <= v.start) {
      gain.cancelScheduledValues(0)
      gain.value = 0
      v.source.stop()
      this.voices.delete(v)
      return
    }
    // Liegt schon ein späteres Ausblenden an, fällt es weg. Das Einblenden am Anfang bleibt.
    gain.cancelScheduledValues(Math.max(time, v.start + FADE_S + 1e-4))
    gain.setValueAtTime(v.piece.gain ?? 1, Math.max(time, v.start + FADE_S))
    gain.linearRampToValueAtTime(0, Math.max(time, v.start + FADE_S) + FADE_S)
    v.source.stop(Math.max(time, v.start + FADE_S) + FADE_S)
  }
}
