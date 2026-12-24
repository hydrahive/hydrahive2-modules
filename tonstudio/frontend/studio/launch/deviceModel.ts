// Launchpad: 8 × 8 Pads und was sie in jeder Ansicht bedeuten. Aufbau und Verhalten wie beim Launchpad X. Reine Funktionen.
// Pads zählen in Lesereihenfolge: 0 oben links, 63 unten rechts.
import { scalePitches, type Scale } from "../../edit/scales"
import type { SlotName, Song, Track } from "../../types"
import type { LiveTrack } from "../live"

export const SIDE = 8
export const PADS: readonly number[] = Array.from({ length: SIDE * SIDE }, (_, i) => i)
export const rowOf = (pad: number): number => Math.floor(pad / SIDE)
export const columnOf = (pad: number): number => pad % SIDE
export const spotOf = (pad: number) => ({ row: rowOf(pad), column: columnOf(pad) })

/** Wartet und spielt */
export const GREEN = "#2bea74"
/** Aufnahme und scharfe Pads */
export const RED = "#ff4d4d"
/** Unbeleuchtet. Das Gerät ist in jedem Farbschema schwarz. */
export const DARK = "#2a2b30"

/** Farbe, in der ein Pad gerade leuchtet: Was spielt, ist grün, was aufnimmt, rot. */
export const shownColor = ({ color, glow, records }: { color: string | null; glow?: "waits" | "plays"; records?: boolean }): string | null =>
  (glow === "plays" ? (records ? RED : GREEN) : color)

/** Spur mit ihrer Stelle im Song, danach richtet sich ihre Farbe */
export interface Lane {
  track: Track
  index: number
}
export const lanesOf = (song: Song): Lane[] => song.tracks.map((track, index) => ({ track, index }))
/** Erste gezeigte Spur. Das Gerät zeigt acht, mehr Spuren schiebt man durch. */
export const clampFrom = (from: number, count: number): number => Math.max(0, Math.min(from, count - SIDE))

/** `frozen`: gefüllt, spielt aber nicht, weil die Spur eingefroren ist */
export type PadState = "empty" | "frozen" | "filled" | "waits" | "plays"
export function padState(track: Track, slot: SlotName, live: LiveTrack | undefined): PadState {
  if (track.slots?.[slot] === undefined) return "empty"
  if (track.kind === "midi" && track.frozen) return "frozen"
  if (live?.next === slot) return "waits"
  return live?.now === slot ? "plays" : "filled"
}

/** Lautstärke in dB je Zeile, von unten. Das unterste Pad schaltet ganz ab. */
export const LEVELS = [-60, -24, -16, -10, -6, -3, 0, 6] as const
/** So viele Pads leuchten, von unten */
export const litLevels = (db: number): number => (db <= LEVELS[0] ? 0 : LEVELS.filter((level) => level <= db + 1e-6).length)
/** Anteil für Hall oder Echo je Zeile, von unten. Das unterste Pad schaltet ganz ab. */
export const SHARES = [0, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1] as const
/** So viele Pads leuchten, von unten. Auch der kleinste Anteil zeigt sich, als 5 %: Das unterste Pad heißt „aus“. */
export const litShares = (share: number): number => (share <= 0 ? 0 : Math.max(2, SHARES.filter((step) => step <= share + 1e-6).length))
/** Panorama je Spalte. Die Mitte sind zwei Pads. */
export const PANS = [-1, -0.6, -0.3, 0, 0, 0.3, 0.6, 1] as const
/** Es leuchtet von der Mitte bis zum eingestellten Wert. */
export function litPan(pan: number, column: number): boolean {
  if (column === 3 || column === 4) return Math.abs(pan) < 0.15 || (pan < 0) === (column === 3)
  const near = Math.abs(PANS[column]) - 0.15
  return Math.sign(PANS[column]) === Math.sign(pan) && Math.abs(pan) >= near
}

export type NoteLayout = "scale" | "chromatic" | "drums"
/** Eine Zeile höher liegt in der Leiter drei Stufen höher, chromatisch fünf Halbtöne (eine Quarte, wie bei der Gitarre). */
const SCALE_ROW = 3
const FOURTH = 5
export const START = { scale: 48, chromatic: 48, drums: 36 } as const satisfies Record<NoteLayout, number>
const TOP = { scale: 84, chromatic: 84, drums: 64 } as const satisfies Record<NoteLayout, number>

/** Ton je Pad, `null`: dort gibt es keinen mehr. Schlagzeug liegt in vier Feldern zu 4 × 4, das tiefste unten links. */
export function padPitches(layout: NoteLayout, first: number, scale: Scale): (number | null)[] {
  const pitches = layout === "scale" ? scalePitches(scale) : []
  const start = pitches.findIndex((p) => p >= first)
  return PADS.map((pad) => {
    const up = SIDE - 1 - rowOf(pad)
    const column = columnOf(pad)
    if (layout === "scale") return start < 0 ? null : pitches[start + up * SCALE_ROW + column] ?? null
    const pitch = layout === "chromatic" ? first + up * FOURTH + column : first + up * 4 + (column % 4) + (column < 4 ? 0 : 32)
    return pitch > 127 ? null : pitch
  })
}

export type Move = "up" | "down" | "left" | "right"
/** Verschiebt das Feld: hoch und runter um eine Oktave (Schlagzeug 16 Klänge), seitlich um einen Ton (Schlagzeug vier). */
export function movePitch(layout: NoteLayout, first: number, move: Move, scale: Scale): number {
  const sign = move === "up" || move === "right" ? 1 : -1
  const far = move === "up" || move === "down"
  let next = first + sign * (layout === "drums" ? (far ? 16 : 4) : far ? 12 : 1)
  if (layout === "scale" && !far) {
    const pitches = scalePitches(scale)
    const at = pitches.findIndex((p) => p >= first)
    next = pitches[at + sign] ?? first
  }
  return Math.max(0, Math.min(TOP[layout], next))
}

/** Vier Reihen der PC-Tastatur zu je acht Tasten, nach ihrer Lage und nicht nach der Beschriftung */
export const PAD_KEYS = [
  ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8"],
  ["KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI"],
  ["KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK"],
  ["KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM", "Comma"],
] as const
const KEY_PLACES = new Map<string, number>(PAD_KEYS.flatMap((row, r) => row.map((code, c): [string, number] => [code, r * SIDE + c])))
/** Clips: die oberen vier Zeilen, mit Umschalt die unteren. Töne: immer die unteren vier. `null`: keine Pad-Taste */
export function padOfKey(code: string, notes: boolean, shift: boolean): number | null {
  const place = KEY_PLACES.get(code)
  return place === undefined ? null : place + (notes || shift ? 4 * SIDE : 0)
}
export const keyOfPad = (pad: number): string => PAD_KEYS[rowOf(pad) % 4][columnOf(pad)]
