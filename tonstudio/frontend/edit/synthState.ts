// Nur für Tests: Der echte Klang-Kern bekommt die Ereignisse einer Spur und nennt den Zustand seines Kanals. So prüft
// nicht die eigene Rechnung sich selbst.
import type { FlatEvent } from "../core/flatten"
import type { MidiTrack } from "../types"
import { SpessaSynthProcessor } from "../vendor/spessasynth/core/index.js"

interface Channel {
  controllerChange(cc: number, value: number): void
  programChange(program: number): void
  pitchWheel(value: number): void
  reset(): void
  setMIDIParameter(name: "pressure", value: number): void
  patch: { bankMSB: number; bankLSB: number; program: number }
  _midiControllers: Int16Array
  _midiParameters: Record<string, unknown>
  generators: { offsets: Int16Array }
  customVibrato: unknown
  drumParams: unknown
}

let shared: Channel | undefined

/** Portamento-Ausgangsnote (84): gilt nur für die nächste Note. */
const ONE_SHOT = new Set([84])

/** Zustand nach allen Ereignissen bis einschließlich jeder Stelle. `times` aufsteigend, in der Einheit der Ereignisse. */
export function synthStates(track: MidiTrack, events: readonly FlatEvent[], times: readonly number[]): string[] {
  shared ??= new SpessaSynthProcessor(44100, { eventsEnabled: false, effectsEnabled: false }).midiChannels[0] as unknown as Channel
  const ch = shared
  ch.reset()
  const { bank, program } = track.instrument
  ch.controllerChange(0, bank & 127)
  ch.controllerChange(32, bank >> 7)
  ch.programChange(program)
  let next = 0
  return times.map((time) => {
    for (; next < events.length && events[next].time <= time; next++) {
      const e = events[next]
      if (e.type !== "event") continue
      const m = e.event
      if (m[1] === "cc") ch.controllerChange(m[2], m[3])
      else if (m[1] === "program") ch.programChange(m[2])
      else if (m[1] === "bend") ch.pitchWheel(m[2])
      else ch.setMIDIParameter("pressure", m[2])
    }
    const { bankMSB, bankLSB, program: sound } = ch.patch
    const cc = Array.from(ch._midiControllers, (v, i) => (ONE_SHOT.has(i) || i >= 120 ? "" : `${i}:${v / 128}`)).filter(Boolean)
    return JSON.stringify([[bankMSB, bankLSB, sound], cc, ch._midiParameters, Array.from(ch.generators.offsets ?? []), ch.customVibrato, ch.drumParams])
  })
}
