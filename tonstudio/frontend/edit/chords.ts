// Akkord-Spur als reine Funktionen für `useStudio.change`. Ein Akkord gilt bis zum nächsten Eintrag, seine Stelle ist
// der Schlüssel. Ändert sich nichts, kommt derselbe Song zurück. Zu viele Einträge werfen einen `EditError`.
import type { Song } from "../types"
import { chordName } from "./chordNames"
import { withinLimits } from "./limits"
import { movePoint, putPoint, removePoint, songTick } from "./points"

export type ChordPoint = Song["chords"][number]

const withChords = (song: Song, chords: ChordPoint[]): Song => (chords === song.chords ? song : withinLimits({ ...song, chords }))

/** Eintrag, der an dieser Stelle gilt */
export const chordAt = (song: Song, tick: number): ChordPoint | undefined =>
  song.chords.reduce<ChordPoint | undefined>((best, c) => (c.tick <= tick && (!best || c.tick >= best.tick) ? c : best), undefined)

/** Setzt oder ändert den Akkord an einer Stelle, in einheitlicher Schreibweise. Ein leerer Name ändert nichts. */
export function setChord(song: Song, tick: number, name: string): Song {
  const at = songTick(tick)
  const written = chordName(name)
  return at === null || !written ? song : withChords(song, putPoint(song.chords, { tick: at, name: written }))
}

/** Ein Akkord, der am Ziel steht, wird ersetzt. Der Name bleibt, wie er ist. */
export function moveChord(song: Song, from: number, to: number): Song {
  const at = songTick(to)
  return at === null ? song : withChords(song, movePoint(song.chords, from, at))
}

/** Der Akkord davor gilt dann weiter. Soll dort keiner gelten, `setChord` mit „N.C.“. */
export const deleteChord = (song: Song, tick: number): Song => withChords(song, removePoint(song.chords, tick))
