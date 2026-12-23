// Kanal-Nachrichten einer MIDI-Datei: Stimmen (Datei-Spur + Port + Kanal) mit Noten, dazu die Regler je Kanal.
import type { MidiEvent } from "../types"
import type { MidiFile } from "./read"
import { change, omit, type ImportReport } from "./report"

/** Note in Datei-Ticks */
export interface RawNote {
  start: number
  end: number
  pitch: number
  velocity: number
}

export interface Voice {
  fileTrack: number
  /** Port × 16 + Kanal */
  channel: number
  notes: RawNote[]
}

export interface Voices {
  voices: Voice[]
  /** Regler, Tonhöhenrad, Druck und Instrumentwechsel je Kanal, nach Zeit geordnet, in Datei-Ticks */
  controls: Map<number, MidiEvent[]>
}

/** Offene Noten einer Tonhöhe, die älteste endet zuerst. */
interface Open {
  notes: RawNote[]
  next: number
}

export function collectVoices(file: MidiFile, report: ImportReport): Voices {
  const voices: Voice[] = []
  const controls = new Map<number, MidiEvent[]>()
  file.tracks.forEach((events, fileTrack) => {
    const own = new Map<number, Voice>()
    const open = new Map<number, Open>()
    let port = 0
    for (const { ticks, statusByte, data } of events) {
      if (statusByte === 0x21 && data.length === 1) port = data[0]
      if (statusByte === 0xf0 || statusByte === 0xf7) omit(report, "sysex")
      if (statusByte < 0x80 || statusByte >= 0xf0) continue
      const channel = port * 16 + (statusByte & 15)
      const kind = statusByte >> 4
      const slot = channel * 128 + data[0]
      if (kind === 9 && data[1] > 0) {
        const note = { start: ticks, end: -1, pitch: data[0], velocity: data[1] }
        getOr(own, channel, () => ({ fileTrack, channel, notes: [] })).notes.push(note)
        getOr(open, slot, () => ({ notes: [], next: 0 })).notes.push(note)
      } else if (kind === 8 || kind === 9) {
        const o = open.get(slot)
        const note = o?.notes[o.next]
        if (!o || !note) continue
        note.end = ticks
        o.next++
        if (kind === 8 && data[1] !== 0 && data[1] !== 64) omit(report, "release_velocity")
      } else if (kind === 10) {
        omit(report, "poly_pressure")
      } else {
        getOr(controls, channel, () => []).push(control(ticks, kind, data))
      }
    }
    const end = events.at(-1)?.ticks ?? 0
    for (const voice of own.values()) {
      for (const note of voice.notes) {
        if (note.end >= 0) continue
        note.end = end
        change(report, "unfinished")
      }
    }
    voices.push(...[...own.values()].sort((a, b) => a.channel - b.channel))
  })
  for (const list of controls.values()) list.sort((a, b) => a[0] - b[0])
  return { voices, controls }
}

function control(ticks: number, kind: number, data: Uint8Array): MidiEvent {
  if (kind === 11) return [ticks, "cc", data[0], data[1]]
  if (kind === 14) return [ticks, "bend", data[0] | (data[1] << 7)]
  return [ticks, kind === 12 ? "program" : "pressure", data[0]]
}

function getOr<K, V>(map: Map<K, V>, id: K, make: () => V): V {
  let value = map.get(id)
  if (value === undefined) map.set(id, (value = make()))
  return value
}

const isBank = (e: MidiEvent) => e[1] === "cc" && (e[2] === 0 || e[2] === 32)

/** Letztes Instrument bis zur ersten Note. Die Bankwahl (CC 0 und 32) gilt erst mit dem nächsten Instrumentwechsel.
 *  Was darin aufgeht, fällt aus der Ereignisliste, alles andere bleibt. */
export function splitInstrument(list: MidiEvent[], firstNote: number): { program: number; bank: number; events: MidiEvent[] } {
  let last = -1
  let program = 0
  let bank = 0
  let msb = 0
  let lsb = 0
  for (let i = 0; i < list.length && list[i][0] <= firstNote; i++) {
    const e = list[i]
    if (e[1] === "cc" && e[2] === 0) msb = e[3]
    if (e[1] === "cc" && e[2] === 32) lsb = e[3]
    if (e[1] === "program") {
      last = i
      program = e[2]
      bank = msb + lsb * 128
    }
  }
  return { program, bank, events: list.filter((e, i) => i > last || !(e[1] === "program" || isBank(e))) }
}
