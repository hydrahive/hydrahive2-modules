// Spielt eingefrorene Spuren: fertiger Klang statt Synthesizer, vor dem Kanalzug der Spur. Folgt derselben Zeitachse wie
// der Ablaufplaner und plant wie dieser nur ein kurzes Stück voraus.
import { planFade, sameFade } from "./fades"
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
  /** Uhrzeit, zu der das Ausblenden dafür beginnt */
  fade: number
  /** Gehört zu keinem Klang mehr und endet nur noch. */
  released: boolean
}

/** Uhrzeit, zu der ein Stück in diesem Abschnitt von vorn beginnt */
const beginOf = (piece: FrozenPiece, span: Span): number => span.at + (piece.at - span.second)
/** Dasselbe Material an derselben Songstelle, vielleicht anders zugeschnitten. Ganze Klänge eingefrorener Spuren nie. */
function continues(a: FrozenPiece, b: FrozenPiece): boolean {
  if (a.length === undefined || b.length === undefined || a.buffer !== b.buffer || (a.gain ?? 1) !== (b.gain ?? 1) || !sameFade(a.fade, b.fade)) return false
  const [rate, other] = [a.rate ?? 1, b.rate ?? 1]
  return Math.abs(rate - other) < 1e-9 && Math.abs((a.offset ?? 0) - a.at * rate - (b.offset ?? 0) + b.at * other) < 1e-6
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

  /**
   * Neue Klänge setzen zur Uhrzeit `at` ein, weggefallene enden dort. Was im neuen Klang genauso weitergeht, spielt ohne
   * neuen Einsatz durch, auch wenn es jetzt früher oder später endet. `false`: Es bleibt alles, wie es ist.
   */
  set(sounds: readonly FrozenSound[], at: number): boolean {
    const next = new Map(sounds.map((sound) => {
      const old = this.sounds.get(sound.trackId)
      return [sound.trackId, old?.sound === sound ? old : { sound, since: at }] as const
    }))
    const same = next.size === this.sounds.size && [...next].every(([id, entry]) => this.sounds.get(id) === entry)
    this.sounds = next
    // Jedes neue Stück führt je Abschnitt nur eine Stimme fort. Bei doppelt liegenden Clips startete `plan` sonst weitere dazu.
    const taken = new Map<Span, Set<FrozenPiece>>()
    for (const v of this.voices) {
      const sound = next.get(v.sound.trackId)?.sound
      if (sound === v.sound || v.released) continue
      const piece = v.stop > at && sound?.delay === v.sound.delay
        ? sound.pieces.find((p) => !taken.get(v.span)?.has(p) && continues(v.piece, p) && beginOf(p, v.span) <= Math.max(at, v.start) + 1e-6 && beginOf(p, v.span) + p.length! > at) : undefined
      if (sound && piece) {
        Object.assign(v, { sound, piece })
        taken.set(v.span, (taken.get(v.span) ?? new Set()).add(piece))
      }
      else this.release(v, at)
    }
    return !same
  }

  /** Startet alles, was vor der Uhrzeit `limit` beginnt. */
  plan(line: Timeline, limit: number): void {
    const now = this.ctx.currentTime
    for (const v of this.voices) {
      if (v.released) continue
      if (!line.has(v.span)) this.release(v, now)
      else this.limit(v, this.stopOf(line, v.piece, v.span, v.sound.delay))
    }
    for (const { sound, since } of this.sounds.values()) {
      const target = this.engine.input(sound.trackId)
      if (!target) continue
      const { delay } = sound
      for (let time = now - MAX_DELAY_S; ;) {
        const span = line.spanAt(time)
        const from = Math.max(line.start, since, span.at + (span.jump ? delay : 0))
        const until = this.until(line, span, delay)
        for (const piece of sound.pieces) {
          const at = beginOf(piece, span)
          const start = Math.max(from, at)
          if (start >= Math.min(limit, until) || until <= now || at + pieceSeconds(piece) <= Math.max(start, now)) continue
          const stop = this.stopOf(line, piece, span, delay)
          if (![...this.voices].some((v) => v.span === span && v.piece === piece && v.stop >= stop)) this.start(sound, piece, span, target, at, start, stop)
        }
        if (span.until >= limit - Math.min(0, delay)) break
        time = span.until
      }
    }
  }

  /** Sofort still, auch was erst geplant ist. Danach beginnt alles mit der Wiedergabe, nicht erst nach der alten Vorausschau. */
  stop(): void {
    this.sounds = new Map([...this.sounds].map(([id, { sound }]) => [id, { sound, since: 0 }]))
    for (const v of this.voices) this.end(v, this.ctx.currentTime)
    this.voices.clear()
  }

  /** Am Loop-Punkt gilt der Versatz der Spur, bei neuem Tempo oder Loop im Lauf geht es ohne Versatz weiter. */
  private until(line: Timeline, span: Span, delay: number): number {
    return span.until === Infinity ? Infinity : span.until + (line.spanAt(span.until).jump ? delay : 0)
  }

  /** Ein Clip endet oft vor seiner Datei. Zählte nur der Abschnitt, begänne er bei jedem Planen noch einmal. */
  private stopOf(line: Timeline, piece: FrozenPiece, span: Span, delay: number): number {
    const until = this.until(line, span, delay)
    return piece.length === undefined ? until : Math.min(until, beginOf(piece, span) + piece.length)
  }

  /** `at`: Uhrzeit, zu der das Stück von vorn begänne */
  private start(sound: FrozenSound, piece: FrozenPiece, span: Span, target: AudioNode, at: number, wanted: number, until: number): void {
    // Verspätet (die Seite stand still): an der richtigen Stelle einsteigen statt das Ganze zu verschieben
    const start = Math.max(wanted, this.ctx.currentTime)
    const inside = start - at
    const full = piece.gain ?? 1
    const rate = piece.rate ?? 1
    const soft = inside > 0 || piece.soft === true
    const source = new AudioBufferSourceNode(this.ctx, { buffer: piece.buffer, playbackRate: rate })
    const envelope = new GainNode(this.ctx, { gain: soft ? 0 : full })
    if (soft) {
      envelope.gain.setValueAtTime(0, start)
      envelope.gain.linearRampToValueAtTime(full, start + FADE_S)
    }
    const faded = piece.fade && new GainNode(this.ctx)
    if (faded) planFade(faded.gain, piece.fade!, start, (second) => at + second - piece.at)
    if (faded) source.connect(envelope).connect(faded).connect(target)
    else source.connect(envelope).connect(target)
    source.start(start, Math.max(0, inside) * rate + (piece.offset ?? 0))
    const voice: Voice = { sound, piece, span, source, envelope, start, stop: Infinity, fade: Infinity, released: false }
    this.voices.add(voice)
    source.onended = () => {
      envelope.disconnect()
      faded?.disconnect()
      this.voices.delete(voice)
    }
    this.end(voice, until)
  }

  private release(v: Voice, at: number): void {
    v.released = true
    this.end(v, at)
  }

  /** Neues Ende einer Stimme, die weiterspielt. Ein späteres gilt nur, solange sie noch nicht ausblendet. */
  private limit(v: Voice, stop: number): void {
    if (stop <= v.stop || v.piece.length === undefined || v.fade <= this.ctx.currentTime) return this.end(v, stop)
    v.envelope.gain.cancelScheduledValues(Math.max(v.fade, v.start + FADE_S + 1e-4))
    v.stop = Infinity
    this.end(v, stop)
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
    v.fade = Math.max(time, v.start + FADE_S)
    gain.setValueAtTime(v.piece.gain ?? 1, v.fade)
    gain.linearRampToValueAtTime(0, v.fade + FADE_S)
    v.source.stop(v.fade + FADE_S)
  }
}
