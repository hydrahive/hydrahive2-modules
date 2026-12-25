// Geplanter Verlauf eines Reglers: Sprünge, Rampen und Annäherungen nach den Formeln der Web-Audio-Norm.
// Wo eine Annäherung beginnt und wann sie als angekommen gilt, folgt dem Verhalten von Chromium (audio_param_timeline.cc,
// Copyright 2011 Google Inc., BSD-3-Clause). Der Code ist eigener, die Werte sind in chromium.test.ts verglichen.

/** So viele Werte rechnet ein Schritt, wie im Browser. engine/echo.ts verlässt sich darauf. */
export const BLOCK = 128

export type EventType = "set" | "linear" | "exponential" | "target"
interface Event {
  type: EventType
  time: number
  /** Ab diesem Abtastwert gilt es */
  frame: number
  value: number
  /** Zeitkonstante, nur bei `target` */
  tau: number
  /** Wert, bei dem eine Annäherung beginnt. Steht fest, sobald sie an der Reihe ist. */
  from: number
}

/** Zeiten kommen aus Rechnungen mit Kommazahlen. So weit daneben zählt noch als derselbe Abtastwert. */
const EDGE = 1e-6
/** Vergangenes fällt erst in größeren Stücken weg, das kostet weniger. */
const PRUNE = 64
/** Nach so vielen Zeitkonstanten gilt eine Annäherung als angekommen, ebenso bei einem so kleinen Abstand. */
const SETTLED = 10
const CLOSE = Math.exp(-SETTLED)

export class Timeline {
  /** Wert, wo nichts geplant ist, sonst der zuletzt gerechnete */
  level: number
  private events: Event[] = []
  /** Ereignis, das gerade gilt, −1: noch keines */
  private at = -1
  private readonly rate: number

  constructor(level: number, rate: number) {
    this.level = level
    this.rate = rate
  }

  get empty(): boolean {
    return this.events.length === 0
  }

  /** `now`: Uhr des Kontexts. Früheres gilt ab jetzt. */
  plan(type: EventType, value: number, time: number, now: number, tau = 0): void {
    if (![value, time, tau].every(Number.isFinite) || time < 0 || tau < 0) throw new RangeError("Ein Regler braucht endliche Werte und Zeiten ab 0")
    // Eine Rampe geht vom vorigen Ereignis aus. Gibt es keines, beginnt sie jetzt.
    if (this.empty && (type === "linear" || type === "exponential")) this.plan("set", this.level, now, now)
    const when = Math.max(time, now), { events } = this
    const next: Event = { type, time: when, frame: when * this.rate - EDGE, value, tau, from: 0 }
    let index = events.length
    while (index > 0 && events[index - 1].time > when) index--
    const twin = events.findIndex((e) => e.time === when && e.type === type)
    if (twin >= 0) events[index = twin] = next
    else events.splice(index, 0, next)
    if (index <= this.at) this.at = index - 1
  }

  /** Streicht alles ab `time`. Auch eine Rampe, die erst danach ankommt: Dann gilt wieder der Wert davor. */
  cancel(time: number): void {
    const first = this.events.findIndex((e) => e.time >= time)
    if (first < 0) return
    this.events.length = first
    this.at = Math.min(this.at, first - 1)
  }

  /** Schreibt den Block ab `frame` nach `out`. `false`: Der Wert bleibt überall gleich, er steht nur in `level`. */
  fill(out: Float32Array, frame: number): boolean {
    if (this.empty) return false
    this.enter(frame, this.level, true)
    this.settle(frame)
    const next = this.events[this.at + 1] as Event | undefined
    if (!this.moving(next) && !(next && next.frame <= frame + BLOCK - 1)) {
      this.level = this.held()
      return false
    }
    for (let i = 0; i < BLOCK;) {
      if (i > 0) this.enter(frame + i, out[i - 1], false)
      const after = this.events[this.at + 1] as Event | undefined
      const end = after ? Math.min(BLOCK, Math.max(i + 1, Math.ceil(after.frame) - frame)) : BLOCK
      if (this.moving(after)) for (; i < end; i++) out[i] = this.between((frame + i) / this.rate, after)
      else out.fill(this.held(), i, end)
      i = end
    }
    this.level = out[BLOCK - 1]
    return true
  }

  /** Geht zum Ereignis, das bei diesem Abtastwert gilt. `last`: der Wert davor, `first`: Hier beginnt ein Block. */
  private enter(frame: number, last: number, first: boolean): void {
    const { events } = this
    while (this.at + 1 < events.length && events[this.at + 1].frame <= frame) {
      const next = events[this.at + 1]
      if (next.type === "target") next.from = this.origin(next, frame, last, first)
      this.at++
    }
    if (this.at < PRUNE) return
    events.splice(0, this.at)
    this.at = 0
  }

  /** Wert, bei dem die Annäherung `next` beginnt: meist der zuletzt gerechnete, nicht der genaue zu ihrer Zeit */
  private origin(next: Event, frame: number, last: number, first: boolean): number {
    if (this.at < 0) return last
    const now = this.events[this.at], exact = (e: Event) => frame - e.frame < 2 * EDGE
    if (now.type === "target") return first && exact(next) ? this.between(next.time, undefined) : last
    // Endet eine Rampe zwischen zwei Abtastwerten und es geht gleich weiter, war ihr Ziel nie zu hören.
    const unheard = now.type !== "set" && now.frame > frame - 1 && !exact(now)
    return unheard ? last : now.value
  }

  /** Ist die letzte Annäherung angekommen, gilt ab diesem Block fest ihr Ziel. */
  private settle(frame: number): void {
    const now = this.events[this.at] as Event | undefined
    if (now?.type !== "target" || this.at < this.events.length - 1 || frame - now.frame < 2 * EDGE) return
    const near = Math.abs(now.value - this.level) < CLOSE * (now.value === 0 ? 1 : Math.abs(this.level))
    if (near || frame / this.rate > now.time + SETTLED * now.tau) now.type = "set"
  }

  private moving(next: Event | undefined): boolean {
    return next?.type === "linear" || next?.type === "exponential" || (this.at >= 0 && this.events[this.at].type === "target")
  }

  private held(): number {
    return this.at < 0 ? this.level : this.events[this.at].value
  }

  /** Wert zwischen dem geltenden Ereignis und dem nächsten */
  private between(time: number, next: Event | undefined): number {
    if (this.at < 0) return this.level
    const now = this.events[this.at], start = now.type === "target" ? now.from : now.value
    if (next?.type === "linear" || next?.type === "exponential") {
      const share = next.time > now.time ? Math.max(0, time - now.time) / (next.time - now.time) : 1
      if (next.type === "linear") return start + (next.value - start) * share
      return start * next.value > 0 ? start * (next.value / start) ** share : start
    }
    if (now.type !== "target" || now.tau === 0) return now.value
    return now.value + (start - now.value) * Math.exp(-Math.max(0, time - now.time) / now.tau)
  }
}
