// Seitenkette aus Noten: Die Absenkung steht als Kurve im Voraus fest und beginnt genau mit der auslösenden Note.
// Gleich für Wiedergabe und Render. In dB sind alle Flanken gerade, deshalb lässt sich die Kurve beliebig stückeln.
import type { FlatEvent } from "../core/flatten"
import type { Sidechain } from "../edit/dynamicsModel"

/** Auslösende Note in Sekunden */
export interface Trigger {
  time: number
  end: number
}
/** Von `at` bis mindestens `until` bleibt die Spur leise. */
export interface Hold {
  at: number
  until: number
}

/**
 * Welche Noten auslösen. `pitch` wie im Pattern, ohne `transpose`. Schlagzeug löst nur mit seinem Anschlag aus, seine
 * Notenlänge hört niemand. Andere Töne halten die Spur unten, solange sie dauern.
 */
export function triggersOf(events: readonly FlatEvent[], pitch: number | null, transpose: number, drums: boolean): Trigger[] {
  const out: Trigger[] = []
  const open = new Map<number, Trigger>()
  for (const e of events) {
    if (e.type === "event") continue
    if (e.type === "off") {
      const trigger = open.get(e.pitch)
      if (trigger && !drums) trigger.end = e.time
      open.delete(e.pitch)
      continue
    }
    if (pitch !== null && (e.type === "on" ? e.pitch - transpose : e.pitch) !== pitch) continue
    const trigger = { time: e.time, end: e.type === "hit" && !drums ? e.end : e.time }
    if (e.type === "on") open.set(e.pitch, trigger)
    out.push(trigger)
  }
  return out
}

export const dbGain = (db: number): number => 10 ** (db / 20)

/** Absenkung einer Spur. `advance` schreibt sie Stück für Stück an den Regler. */
export class Envelope {
  /** Jetzige Absenkung, 0 oder negativ */
  db = 0
  /** Bis hierhin ist geplant */
  done: number
  held = -Infinity
  param: AudioParam | null

  constructor(param: AudioParam | null, start: number) {
    this.param = param
    this.done = start
  }

  /** Plant bis `to`. `holds` beginnen darin, aufsteigend. */
  advance(to: number, { amount_db: depth, attack_ms, release_ms }: Pick<Sidechain, "amount_db" | "attack_ms" | "release_ms">, holds: readonly Hold[]): void {
    let next = 0
    let at = this.done
    while (at < to) {
      for (; next < holds.length && holds[next].at <= at + 1e-9; next++) this.held = Math.max(this.held, holds[next].until)
      const down = at < this.held
      const goal = down ? -depth : 0
      const stop = Math.min(to, holds[next]?.at ?? Infinity, down ? this.held : Infinity)
      if (this.db === goal) { at = stop; continue }
      // Ein erneuter Anschlag mitten im Loslassen kommt entsprechend früher unten an.
      const speed = Math.max(depth, 1) / ((goal < this.db ? attack_ms : release_ms) / 1000)
      const reached = at + Math.abs(goal - this.db) / speed
      const end = Math.min(stop, reached)
      const db = end === reached ? goal : this.db + Math.sign(goal - this.db) * speed * (end - at)
      if (end > at) {
        this.param?.setValueAtTime(dbGain(this.db), at)
        this.param?.exponentialRampToValueAtTime(dbGain(db), end)
      }
      this.db = db
      at = end
    }
    this.done = Math.max(this.done, to)
  }
}
