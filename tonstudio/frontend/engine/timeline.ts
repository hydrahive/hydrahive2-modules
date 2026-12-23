// Welche Songstelle erklingt wann? Zeitachse aus Abschnitten auf der Uhr des AudioContext. Ein neuer Abschnitt beginnt
// am Loop-Punkt oder wenn sich Tempo oder Loop im Lauf ändern. Reine Rechnung ohne Web Audio.
import type { TempoClock } from "../core/time"

/** Ticks, `to` gehört nicht mehr dazu */
export interface Loop {
  from: number
  to: number
}

export interface Span {
  /** Uhrzeit von Anfang und Ende, ohne Loop endet der letzte Abschnitt nie */
  at: number
  until: number
  /** Songstelle am Anfang, in Sekunden nach `clock` */
  second: number
  clock: TempoClock
  /** Am Anfang springt der Song an den Loop-Anfang zurück */
  jump: boolean
}

/** Kürzere Loops gelten als keiner: Sie ergäben nur ein Knattern und beliebig viele Sprünge je Vorausschau. */
export const MIN_LOOP_S = 0.05

/** Songstelle zu einer Uhrzeit, vor dem Start auch früher als die Startstelle */
export function secondIn(span: Span, time: number): number {
  return span.second + (time - span.at)
}

/** Dieselbe Songstelle in Sekunden einer anderen Tempokarte */
export function convert(second: number, from: TempoClock, to: TempoClock): number {
  return from === to ? second : to.toSeconds(from.toTicks(second))
}

export class Timeline {
  /** Uhrzeit, zu der die Wiedergabe beginnt */
  readonly start: number
  private spans: Span[]
  private bounds: Loop | null = null

  constructor(at: number, second: number, clock: TempoClock, loop: Loop | null) {
    this.start = at
    this.setBounds(clock, loop)
    this.spans = [this.span(at, second, clock, false)]
  }

  /** Neues Tempo oder neuer Loop ab einer Uhrzeit, die Songstelle bleibt. Hinter dem Loop-Ende läuft der Song weiter. */
  change(at: number, clock: TempoClock, loop: Loop | null): void {
    const here = this.spanAt(at)
    const second = convert(secondIn(here, at), here.clock, clock)
    this.spans = this.spans.filter((s) => s.at < at)
    const last = this.spans[this.spans.length - 1]
    if (last) last.until = at
    this.setBounds(clock, loop)
    this.spans.push(this.span(at, second, clock, here.jump && here.at === at))
  }

  /** Gehört der Abschnitt noch dazu? Neues Tempo und neuer Loop ersetzen, was danach käme. */
  has(span: Span): boolean {
    return this.spans.includes(span)
  }

  /** Abschnitt zu einer Uhrzeit. Vor dem Start gilt der erste. */
  spanAt(time: number): Span {
    let last = this.spans[this.spans.length - 1]
    while (last.until <= time) {
      last = this.span(last.until, this.bounds!.from, last.clock, true)
      this.spans.push(last)
    }
    for (let i = this.spans.length - 1; i > 0; i--) if (this.spans[i].at <= time) return this.spans[i]
    return this.spans[0]
  }

  tickAt(time: number): number {
    const span = this.spanAt(time)
    return span.clock.toTicks(secondIn(span, Math.max(time, span.at)))
  }

  /** Uhrzeit, zu der eine Songstelle ohne weiteren Loop erreicht ist. Mit Loop davor: nie. */
  reaches(second: number): number {
    const last = this.spans[this.spans.length - 1]
    return last.until === Infinity ? last.at + Math.max(0, second - last.second) : Infinity
  }

  /** Vergisst Abschnitte, die vor dieser Uhrzeit zu Ende waren. */
  prune(before: number): void {
    while (this.spans.length > 1 && this.spans[1].at <= before) this.spans.shift()
  }

  private setBounds(clock: TempoClock, loop: Loop | null): void {
    const bounds = loop && { from: clock.toSeconds(loop.from), to: clock.toSeconds(loop.to) }
    this.bounds = bounds && bounds.to - bounds.from >= MIN_LOOP_S ? bounds : null
  }

  private span(at: number, second: number, clock: TempoClock, jump: boolean): Span {
    const b = this.bounds
    return { at, second, clock, jump, until: b && second < b.to ? at + (b.to - second) : Infinity }
  }
}
