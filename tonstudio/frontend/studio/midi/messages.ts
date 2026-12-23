// MIDI-Bytes eines Geräts → Gespieltes. Reine Funktion ohne Uhr und Browser.
import type { PlayEvent } from "../record/playEvents"

/** „Alle Noten aus“ des Geräts. Welche das sind, weiß nur, wer die gehaltenen Tasten mitzählt (route.ts). */
export interface Release { type: "release"; time: number }

/** `channel` 1–16 */
export interface MidiMessage { channel: number; event: PlayEvent | Release }

export interface Parsed {
  messages: MidiMessage[]
  /** Laufender Status für das nächste Paket desselben Geräts, 0 = keiner */
  running: number
}

/** Ab hier sind Regler keine Regler mehr, sondern Befehle an den Kanal. */
const MODE_COMMANDS = 120
const RESET_CONTROLLERS = 121
const LOCAL_CONTROL = 122

/** Kanal-Filter: 0 lässt alle Kanäle durch, sonst nur diesen (1–16). */
export const hears = (filter: number, channel: number): boolean => filter === 0 || filter === channel

/** Datenbytes je Nachrichtenart 8–14 (obere vier Bit des Status) */
const dataBytes = (kind: number): number => (kind === 12 || kind === 13 ? 1 : 2)

/**
 * `running`: Status aus dem vorigen Paket.
 *
 * Jedes Paket enthält laut Web MIDI ganze Nachrichten. Fehlt am Ende ein Byte, verfällt die angefangene Nachricht, sonst
 * entstünde aus zwei Bruchstücken eine Note, die niemand gespielt hat.
 */
export function parseMidi(bytes: ArrayLike<number>, time: number, running = 0): Parsed {
  const messages: MidiMessage[] = []
  let first = -1
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]
    if (byte >= 0xf8) continue          // Takt, Start, „bin noch da“: darf überall stehen und unterbricht nichts
    if (byte >= 0x80) {
      // Die übrigen Systemnachrichten heben den laufenden Status auf. Ihre Datenbytes fallen damit unten durch, auch SysEx.
      running = byte < 0xf0 ? byte : 0
      first = -1
      continue
    }
    if (running === 0) continue
    if (first < 0 && dataBytes(running >> 4) === 2) {
      first = byte
      continue
    }
    const event = translate(running >> 4, first, byte, time)
    if (event) messages.push({ channel: (running & 15) + 1, event })
    first = -1
  }
  return { messages, running }
}

/** Programmwechsel und Tastendruck (Aftertouch) kennt `PlayEvent` nicht, sie entfallen. */
function translate(kind: number, a: number, b: number, time: number): PlayEvent | Release | null {
  switch (kind) {
    case 8: return { type: "off", pitch: a, time }
    case 9: return b === 0 ? { type: "off", pitch: a, time } : { type: "on", pitch: a, velocity: b, time }
    case 11:
      if (a < MODE_COMMANDS) return { type: "cc", controller: a, value: b, time }
      return a === RESET_CONTROLLERS || a === LOCAL_CONTROL ? null : { type: "release", time }
    case 14: return { type: "bend", value: a | (b << 7), time }
    default: return null
  }
}
