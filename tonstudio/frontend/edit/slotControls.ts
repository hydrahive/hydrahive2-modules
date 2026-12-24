// Regler für einen Platz des Launchpads, der aus einem Bereich des Songs entsteht (fillSlots.ts): Er stellt selbst ein, was
// im Song schon vorher eingestellt war. Gerechnet wird wie bei den Stand-Blöcken in seamState.ts.
import { CC_RESET, firstAt, stateAt } from "../core/chase"
import type { FlatEvent } from "../core/flatten"
import type { MidiEvent, MidiTrack, Song } from "../types"
import { controlsOf, eventsOf, isStatePart, type Moment, transition } from "./seamState"

/** Regler eines Bereichs: `start` stellt den Stand vom Anfang her, `inside` sind die eigenen. */
export interface Control {
  start: MidiEvent[]
  inside: FlatEvent[]
  /** Die eigenen genügen: nach dem Umschalten, das Pedal und Tonhöhenrad selbst löst, und im nächsten Durchlauf. */
  complete: boolean
}

/**
 * Vor einem Platz kann jeder andere geklungen haben, auch er selbst bis zu seinem Ende. `start` nennt deshalb jeden Regler,
 * den die Spur irgendwo benutzt, auch wenn er in Grundstellung steht. Was der Bereich gleich selbst einstellt, bleibt weg.
 * Der erste Aufruf je Spur schreibt ihre Regler aus, der zweite gilt für einen Bereich.
 */
export function controlsIn(song: Song, track: MidiTrack): (from: number, to: number) => Control {
  const events = eventsOf(song.patterns, track, track.parts)
  const any = stateOf(unknown(events))
  return (from, to) => {
    // Stand-Blöcke stehen vor allen anderen Reglern derselben Stelle und gehören zum Stand davor.
    const state = track.parts.filter((p) => p.tick_start === from && isStatePart(song.patterns, p))
      .reduce((n, p) => n + song.patterns[p.pattern_id].events.length, 0)
    const at = firstAt(events, from) + state
    const inside = events.slice(at, firstAt(events, to))
    const own = inside.filter((e) => e.time === from)
    const moment = (before: FlatEvent[]): Moment => ({ before: controlsOf(track, stateAt(before, Infinity)), after: controlsOf(track, stateAt([...before, ...own], Infinity)) })
    const before = stateOf(events.slice(0, at))
    const want = moment(before)
    const complete = [[...any, RESET], [...before, ...inside]].every((now) => transition(moment(now), want).length === 0)
    return { start: transition(moment(any), want), inside, complete }
  }
}

const flat = (event: MidiEvent): FlatEvent => ({ time: 0, type: "event", event })
const RESET = flat([0, "cc", CC_RESET, 0])
/** Dieselbe Wirkung mit weniger Ereignissen */
const stateOf = (events: FlatEvent[]): FlatEvent[] => stateAt(events, Infinity).map(flat)

/** Alle Regler der Spur auf einem Wert, den es nicht gibt. Programme zuerst, sie setzen Einstellungen von Trommeln zurück. */
function unknown(events: FlatEvent[]): FlatEvent[] {
  const all = events.flatMap((e) => (e.type === "event" ? [e.event] : []))
  const sound = (e: MidiEvent) => e[1] === "program" || (e[1] === "cc" && (e[2] === 0 || e[2] === 32))
  const selects = (e: MidiEvent) => e[1] === "cc" && e[2] >= 98 && e[2] <= 101
  const lost = (e: MidiEvent): MidiEvent => (e[1] === "cc" ? [0, "cc", e[2], -1] : [0, e[1], -1])
  return [
    ...all.filter(sound).map(lost), ...all.filter((e) => !sound(e) && !(e[1] === "cc" && e[2] === CC_RESET)).map((e) => (selects(e) ? e : lost(e))),
    ...all.filter(selects).map(lost),
  ].map(flat)
}
