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
  resetDrumParams(): void
  setMIDIParameter(name: "pressure", value: number): void
  patch: { bankMSB: number; bankLSB: number; program: number }
  _midiControllers: Int16Array
  _midiParameters: Record<string, unknown>
  customVibrato: unknown
  drumParams: unknown
}

let shared: Channel | undefined
/** Nur ein Schlagzeug-Kanal kennt auch die Einstellungen einzelner Trommeln. */
const DRUMS = 9

/** Bank steht in `patch`. Dateneingabe wirkt über ihren Parameter, 84 nur auf die nächste Note, 96/97 kennt der Kern nicht. */
const IGNORED = new Set([0, 32, 6, 38, 84, 96, 97])

/** Zustand nach allen Ereignissen bis einschließlich jeder Stelle. `times` aufsteigend, in der Einheit der Ereignisse. */
export function synthStates(track: MidiTrack, events: readonly FlatEvent[], times: readonly number[]): string[] {
  shared ??= new SpessaSynthProcessor(44100, { eventsEnabled: false, effectsEnabled: false }).midiChannels[DRUMS] as unknown as Channel
  const ch = shared
  ch.reset()
  const { bank, program } = track.instrument
  ch.controllerChange(0, bank & 127)
  ch.controllerChange(32, bank >> 7)
  ch.programChange(program)
  /** Die Bank wirkt erst mit dem Programmwechsel. */
  let sound = JSON.stringify(ch.patch)
  let next = 0
  return times.map((time) => {
    for (; next < events.length && events[next].time <= time; next++) {
      const e = events[next]
      if (e.type !== "event") continue
      const m = e.event
      if (m[1] === "cc") ch.controllerChange(m[2], m[3])
      else if (m[1] === "program") {
        ch.programChange(m[2])
        // Mit geladener Klangbank macht der Kern das selbst, ohne bricht er vorher ab.
        ch.resetDrumParams()
        sound = JSON.stringify(ch.patch)
      }
      else if (m[1] === "bend") ch.pitchWheel(m[2])
      else ch.setMIDIParameter("pressure", m[2])
    }
    const { bankMSB, bankLSB, program: number } = ch.patch
    const cc = Array.from(ch._midiControllers, (v, i) => (IGNORED.has(i) || i >= 120 ? "" : `${i}:${v / 128}`)).filter(Boolean)
    return JSON.stringify([sound, [bankMSB, bankLSB, number], cc, ch._midiParameters, ch.customVibrato, ch.drumParams])
  })
}
