// Bildschirm-Klaviatur: welche Tasten es gibt, wo sie liegen und welche PC-Taste sie spielt. Reine Funktionen.
import { create } from "zustand"
import { isBlack } from "../piano/roll"

/** Physische Tasten, die untere Reihe sind die weißen. Sie gelten unabhängig von der Beschriftung der Tastatur. */
export const KEY_CODES = [
  "KeyA", "KeyW", "KeyS", "KeyE", "KeyD", "KeyF", "KeyT", "KeyG", "KeyY", "KeyH", "KeyU", "KeyJ", "KeyK", "KeyO", "KeyL", "KeyP", "Semicolon",
] as const
export const OCTAVE_DOWN = "KeyZ"
export const OCTAVE_UP = "KeyX"
const OCTAVE = 12

/** Links liegt immer ein C, rechts auch. */
export const keyCount = (octaves: number): number => octaves * OCTAVE + 1
export const startPitch = (drums: boolean): number => (drums ? 36 : 48)
export const moveOctave = (first: number, by: 1 | -1, octaves: number): number => {
  const next = first + by * OCTAVE
  return next < 0 || next + keyCount(octaves) > 128 ? first : next
}
/** Ton der ersten PC-Taste: beim Schlagzeug ganz links, sonst eine Oktave höher */
export const pcBase = (first: number, drums: boolean): number => (drums ? first : first + OCTAVE)

export interface PianoKey {
  pitch: number
  black: boolean
  /** Linker Rand und Breite, in Breiten einer weißen Taste */
  left: number
  width: number
}
const BLACK_WIDTH = 0.6

export function pianoKeysFrom(first: number, octaves: number): PianoKey[] {
  let white = 0
  return Array.from({ length: keyCount(octaves) }, (_, i) => {
    const pitch = first + i
    const black = isBlack(pitch)
    return { pitch, black, left: black ? white - BLACK_WIDTH / 2 : white++, width: black ? BLACK_WIDTH : 1 }
  })
}
export const whiteCount = (octaves: number): number => octaves * 7 + 1

/** Höhe der schwarzen Tasten als Anteil */
export const BLACK_HEIGHT = 0.62
/** Taste an einer Stelle, beide Angaben 0 bis 1. Weiter unten klingt es lauter. Daneben zählt der Rand. */
export function keyAt(keys: readonly PianoKey[], octaves: number, x: number, y: number): { pitch: number; share: number } {
  const at = Math.min(0.9999, Math.max(0, x)) * whiteCount(octaves)
  const down = Math.min(1, Math.max(0, y))
  const hit = (k: PianoKey) => at >= k.left && at < k.left + k.width
  const black = down < BLACK_HEIGHT ? keys.find((k) => k.black && hit(k)) : undefined
  const key = black ?? keys.find((k) => !k.black && hit(k))!
  return { pitch: key.pitch, share: black ? down / BLACK_HEIGHT : down }
}

export const useKeys = create<{ open: boolean }>()(() => ({ open: false }))
export const showKeys = (open: boolean): void => useKeys.setState({ open })
