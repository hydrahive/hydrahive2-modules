// Ordnung der Gruppen in der Spurliste: Spuren einer Gruppe stehen immer beieinander, Gruppen ohne Spur gibt es nicht.
import type { Song, Track, TrackGroup } from "../types"
import { tidyMixes } from "./mixUpkeep"

/** Dieselbe Spur in einer anderen Gruppe, ohne Angabe in keiner. Dann fehlt das Feld. */
export function inGroup(track: Track, group: string | undefined): Track {
  if (track.group === group) return track
  const { group: _, ...rest } = track
  return (group === undefined ? rest : { ...rest, group }) as Track
}

/** Neue Spuren und Gruppen. Leere Gruppen fallen weg, ohne Gruppen fehlt das Feld. Was wegfällt, vergessen auch die Mix-Stände. */
export function withTracks(song: Song, tracks: Track[], groups: readonly TrackGroup[] = song.groups ?? []): Song {
  const used = new Set(tracks.map((t) => t.group))
  const kept = groups.filter((g) => used.has(g.id))
  const { groups: old, ...rest } = song
  if (kept.length === 0) return tidyMixes({ ...rest, tracks })
  return tidyMixes({ ...rest, tracks, groups: kept.length === old?.length && kept.every((g, i) => g === old[i]) ? old : kept })
}

/** Nächster Platz ab `index`, an dem eine Gruppe nicht zerrissen wird */
export function outside(tracks: readonly Track[], index: number): number {
  let at = index
  while (at > 0 && at < tracks.length && tracks[at].group !== undefined && tracks[at - 1].group === tracks[at].group) at++
  return at
}

/** Platz für eine Spur der Gruppe: `index`, wenn er an sie grenzt, sonst hinter ihrer letzten Spur */
export function inside(tracks: readonly Track[], index: number, group: string): number {
  if (tracks[index - 1]?.group === group || tracks[index]?.group === group) return index
  const last = tracks.findLastIndex((t) => t.group === group)
  return last < 0 ? outside(tracks, index) : last + 1
}
