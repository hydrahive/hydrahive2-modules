// Tippen fürs Tempo: aus den Zeitpunkten der letzten Schläge ein Tempo, und wo es im Song gilt. Reine Funktionen.
import type { Song } from "../types"
import { barAt } from "./bars"

/** Nach so langer Pause beginnt eine neue Reihe. Langsamer als 30 Schläge je Minute lässt sich also nicht tippen. */
export const TAP_PAUSE_MS = 2000
/** Mittel aus höchstens so vielen Schlägen, damit ein Tempowechsel beim Tippen bald ankommt */
const TAPS_KEPT = 8
/** Ab so vielen Schlägen gilt das Ergebnis. Ein versehentlicher Doppelklick ändert noch nichts. */
const TAPS_NEEDED = 3
/** Grenze des Song-Formats (backend/song_model_midi.py) */
const MAX_BPM = 400

/** Songstellen kommen aus Sekunden zurückgerechnet und liegen einen Hauch neben dem ganzen Tick. */
const TOLERANCE = 1e-6

export function addTap(taps: readonly number[], now: number): number[] {
  const last = taps.at(-1)
  return last === undefined || now - last > TAP_PAUSE_MS || now < last ? [now] : [...taps, now].slice(-TAPS_KEPT)
}

/** Schläge je Minute, `null` solange es zu wenige sind */
export function tapRate(taps: readonly number[]): number | null {
  const span = (taps.at(-1) ?? 0) - (taps[0] ?? 0)
  return taps.length < TAPS_NEEDED || span <= 0 ? null : (60_000 * (taps.length - 1)) / span
}

/** Stelle in der Tempokarte, deren Tempo bei `tick` gilt */
export const tempoIndex = (map: Song["tempo_map"], tick: number): number =>
  Math.max(0, map.findLastIndex((p) => p.tick <= tick + TOLERANCE))

/**
 * Setzt das Tempo des Abschnitts, in dem `tick` liegt, bis zum nächsten Tempowechsel. Ein Schlag ist eine Zählzeit wie
 * beim Klick: ein Viertel bei 4/4, ein Achtel bei 6/8. BPM zählt immer Viertel.
 */
export function setTappedTempo(song: Song, tick: number, rate: number): Song {
  const { den } = barAt(song.signature_map, tick).signature
  const bpm = Math.min(MAX_BPM, Math.max(1, Math.round((rate * 4) / den)))
  const index = tempoIndex(song.tempo_map, tick)
  if (song.tempo_map[index]?.bpm === bpm) return song
  const tempo_map = song.tempo_map.length === 0 ? [{ tick: 0, bpm }] : song.tempo_map.map((p, i) => (i === index ? { ...p, bpm } : p))
  return { ...song, tempo_map, bpm: tempo_map[0].bpm }
}
