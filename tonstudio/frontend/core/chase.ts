// Einstieg mitten im Song: bringt Regler, Instrument und Tonhöhenrad auf den Stand, den sie an dieser Stelle haben.
// Noten, die vorher begonnen haben, werden nicht nachgeholt. Reine Funktion, gleich für Wiedergabe und Render.
import type { MidiEvent } from "../types"
import type { FlatEvent, TrackEvents } from "./flatten"

export const CC_RESET = 121
/** Bankwahl und (N)RPN wirken erst in ihrer Reihenfolge, hier zählt nicht nur der letzte Wert. */
export const ORDERED = new Set([0, 32, 6, 38, 96, 97, 98, 99, 100, 101])
/** Setzt „Regler zurücksetzen“ auf Grundstellung (RP-15), frühere Werte sind damit hinfällig. */
export const RESET_BY_121 = ["bend", "pressure", ...[1, 11, 33, 43, 64, 65, 66, 67].map((cc) => `cc${cc}`)]

/** Alle Ereignisse ab `from`. Der Stand der Regler davor steht mit der Zeit `from` am Anfang. */
export function eventsFrom(track: TrackEvents, from: number): FlatEvent[] {
  const start = firstAt(track.events, from)
  const later = track.events.slice(start)
  const sounding = new Set<number>()
  const played = later.filter((e) => {
    if (e.type === "on") sounding.add(e.pitch)
    return e.type !== "off" || sounding.has(e.pitch)
  })
  return [...stateBefore(track.events.slice(0, start)).map((event): FlatEvent => ({ time: from, type: "event", event })), ...played]
}

/** Stand der Regler vor einer Stelle, als Ereignisse in Sendereihenfolge */
export function stateAt(events: readonly FlatEvent[], time: number): MidiEvent[] {
  return stateBefore(events.slice(0, firstAt(events, time)))
}

/** Index des ersten Ereignisses ab `time` */
export function firstAt(events: readonly FlatEvent[], time: number): number {
  let low = 0
  let high = events.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (events[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}

function stateBefore(events: readonly FlatEvent[]): MidiEvent[] {
  const state = new Map<string, MidiEvent>()
  events.forEach((e, index) => {
    if (e.type !== "event") return
    const event = e.event
    let key: string = event[1]
    if (event[1] === "cc") {
      const cc = event[2]
      if (cc === CC_RESET) for (const old of RESET_BY_121) state.delete(old)
      else if (cc >= 120) return
      key = ORDERED.has(cc) ? `cc${cc}#${index}` : `cc${cc}`
    } else if (event[1] === "program") key = `program#${index}`
    // Neu einsortieren, damit die Reihenfolge der letzten Änderung entspricht
    state.delete(key)
    state.set(key, event)
  })
  return [...state.values()]
}
