// Ereignisse des Ablaufplaners → Bytes für ein Gerät. Reine Funktionen, `channel` ist 1–16.
import { patchOf } from "../../engine/banks"
import type { Instrument, MidiEvent } from "../../types"

export const CLOCK = 0xf8
export const START = 0xfa
export const CONTINUE = 0xfb
export const STOP = 0xfc

const status = (kind: number, channel: number): number => kind | (channel - 1)
const cc = (channel: number, controller: number, value: number): number[] => [status(0xb0, channel), controller, value]

export const noteOn = (channel: number, pitch: number, velocity: number): number[] => [status(0x90, channel), pitch, velocity]
export const noteOff = (channel: number, pitch: number): number[] => [status(0x80, channel), pitch, 0]
export const pedal = (channel: number, value: number): number[] => cc(channel, 64, value)
/** Alle Noten aus, Pedal hoch */
export const allOff = (channel: number): number[] => [...cc(channel, 123, 0), ...pedal(channel, 0)]

const BANK = [0, 32]
/** Trennt bei einem Keyboard Tasten und Klang, bis man es ausschaltet. Aus einer fremden MIDI-Datei darf das nicht kommen. */
const LOCAL_CONTROL = 122

/** Leer, wenn das Ereignis nicht hinausgeht. `program`: siehe `Sink`. */
export function eventBytes(channel: number, event: MidiEvent, program = true): number[] {
  switch (event[1]) {
    case "cc": return event[2] === LOCAL_CONTROL || (!program && BANK.includes(event[2])) ? [] : cc(channel, event[2], event[3])
    case "bend": return [status(0xe0, channel), event[2] & 127, event[2] >> 7]
    case "program": return program ? [status(0xc0, channel), event[2]] : []
    case "pressure": return [status(0xd0, channel), event[2]]
  }
}

const RPN = [6, 38, 96, 97, 98, 99, 100, 101]
const rpn = (id: number, value: number): [number, number][] => [[101, 0], [100, id], [6, value], [38, 0]]
/** Umfang des Tonhöhenrads 2 Halbtöne, Stimmung in der Mitte, danach kein Parameter mehr angewählt */
const RPN_DEFAULTS = [...rpn(0, 2), ...rpn(1, 64), ...rpn(2, 64), [101, 127], [100, 127]]

/**
 * Grundstellung vor dem Reglerstand einer Songstelle. Was CC 121 stehen lässt (Lautstärke, Panorama, Klangregler,
 * Stimmung), geht nur zurück, wenn der Song es verstellt hat (`touched`): Sonst verlöre das Gerät seine Einstellung.
 */
export function resetBytes(channel: number, touched: ReadonlySet<number>, instrument: Instrument | null): number[] {
  const values = [[121, 0]]
  if (touched.has(7)) values.push([7, 100])
  for (const controller of [10, 71, 72, 73, 74, 75, 76, 77, 78]) if (touched.has(controller)) values.push([controller, 64])
  if (RPN.some((controller) => touched.has(controller))) values.push(...RPN_DEFAULTS)
  const out = values.flatMap(([controller, value]) => cc(channel, controller, value))
  return instrument ? [...out, ...patchBytes(channel, instrument)] : out
}

/** Instrument der Spur: Bank, dann Programm */
export function patchBytes(channel: number, instrument: Instrument): number[] {
  const { msb, lsb, program } = patchOf(instrument, 0)
  return [...cc(channel, 0, msb), ...cc(channel, 32, lsb), status(0xc0, channel), program]
}

/** Song-Position in Sechzehnteln. Mehr als 14 Bit (1024 Takte im 4/4) kennt MIDI nicht. */
export function songPosition(sixteenth: number): number[] {
  const at = Math.min(sixteenth, 0x3fff)
  return [0xf2, at & 127, at >> 7]
}
