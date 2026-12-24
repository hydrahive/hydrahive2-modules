// Spur-Gruppen als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song zurück, unberührte
// Spuren bleiben dieselben Objekte. Die Ordnung (Spuren beieinander, keine leeren Gruppen) hält groupList.ts.
import type { Song, Track, TrackGroup } from "../types"
import { dropSources, moveSource } from "./dynamics"
import { inGroup, outside, withTracks } from "./groupList"
import { withinLimits, withinLooseLimit } from "./limits"
import { copyInMixes, mixedGroupIds } from "./mixUpkeep"
import { clamp, freshIds } from "./parts"
import { GAIN_MAX, GAIN_MIN } from "../studio/trackEdits"
import { COLOR, copyName, copyTracks, insert, moveTrack, shortName } from "./tracks"

/** Platz weiter oben oder unten */
export type Direction = -1 | 1

const find = (song: Song, id: string) => song.groups?.find((g) => g.id === id)
const newId = (song: Song) => freshIds("g", [...(song.groups ?? []).map((g) => g.id), ...mixedGroupIds(song)])()
const membersOf = (song: Song, id: string) => song.tracks.filter((t) => t.group === id)

/** Fasst Spuren an der Stelle der obersten zusammen. Aus anderen Gruppen gehen sie dabei heraus. */
export function groupTracks(song: Song, ids: Iterable<string>, name: string): Song {
  const chosen = new Set(ids)
  const first = song.tracks.findIndex((t) => chosen.has(t.id))
  if (first < 0) return song
  const group: TrackGroup = { id: newId(song), name: shortName(name), color: null, mute: false, solo: false }
  const rest = song.tracks.filter((t) => !chosen.has(t.id))
  const members = song.tracks.filter((t) => chosen.has(t.id)).map((t) => inGroup(t, group.id))
  return withTracks(song, insert(rest, members, outside(rest, first)), [...(song.groups ?? []), group])
}

function patchGroup(song: Song, id: string, patch: Partial<Omit<TrackGroup, "id">>): Song {
  const group = find(song, id)
  if (!group || (Object.keys(patch) as (keyof typeof patch)[]).every((k) => patch[k] === group[k])) return song
  return { ...song, groups: song.groups!.map((g) => (g === group ? { ...g, ...patch } : g)) }
}

export const renameGroup = (song: Song, id: string, name: string): Song => patchGroup(song, id, { name: shortName(name) })
/** „#rrggbb“ oder `null` für die Farbe der ersten Spur. Andere Angaben ändern nichts. */
export const setGroupColor = (song: Song, id: string, color: string | null): Song =>
  color === null || COLOR.test(color) ? patchGroup(song, id, { color }) : song
export const toggleGroupMute = (song: Song, id: string): Song => patchGroup(song, id, { mute: !find(song, id)?.mute })
export const toggleGroupSolo = (song: Song, id: string): Song => patchGroup(song, id, { solo: !find(song, id)?.solo })

const tenths = (db: number) => Math.round(clamp(db, GAIN_MIN, GAIN_MAX) * 10) / 10 || 0      // nie −0
/** Lautstärke der ganzen Gruppe. In Grundstellung fehlt das Feld, so schreibt es auch der Server. */
export const setGroupGain = (song: Song, id: string, db: number): Song => (Number.isFinite(db) ? mixGroup(song, id, "gain_db", tenths(db)) : song)
export const setGroupPan = (song: Song, id: string, pan: number): Song =>
  Number.isFinite(pan) ? mixGroup(song, id, "pan", Math.round(clamp(pan, -1, 1) * 100) / 100 || 0) : song
function mixGroup(song: Song, id: string, field: "gain_db" | "pan", value: number): Song {
  const group = find(song, id)
  if (!group || (group[field] ?? 0) === value) return song
  const { [field]: _, ...rest } = group
  return { ...song, groups: song.groups!.map((g) => (g === group ? (value === 0 ? rest : { ...rest, [field]: value }) : g)) }
}
/** Lautstärke der Summe */
export const setMasterGain = (song: Song, db: number): Song =>
  !Number.isFinite(db) || song.master.gain_db === tenths(db) ? song : { ...song, master: { ...song.master, gain_db: tenths(db) } }
/** Zielwert der Lautheit in LUFS, −40 bis 0. Nur zum Vergleichen, am Klang ändert er nichts. */
export const setLoudnessTarget = (song: Song, lufs: number): Song => {
  const next = Math.round(clamp(lufs, -40, 0) * 10) / 10 || 0
  return !Number.isFinite(lufs) || song.master.loudness_lufs === next ? song : { ...song, master: { ...song.master, loudness_lufs: next } }
}

/** Löst eine Gruppe auf. Ihre Spuren bleiben, wo sie sind. */
export const releaseGroup = (song: Song, id: string): Song =>
  find(song, id) ? withTracks(song, song.tracks.map((t) => (t.group === id ? inGroup(t, undefined) : t))) : song

/** Hängt Spuren unten an eine Gruppe an. Wer schon darin ist, bleibt an seinem Platz. */
export function joinGroup(song: Song, ids: Iterable<string>, group: string): Song {
  const wanted = new Set(ids)
  const joins = (t: Track) => wanted.has(t.id) && t.group !== group
  const added = song.tracks.filter(joins)
  if (added.length === 0 || !find(song, group)) return song
  const rest = song.tracks.filter((t) => !joins(t))
  return withTracks(song, insert(rest, added.map((t) => inGroup(t, group)), rest.findLastIndex((t) => t.group === group) + 1))
}

/** Nimmt Spuren aus ihren Gruppen. Sie stehen danach in alter Reihenfolge direkt darunter. */
export function leaveGroup(song: Song, ids: Iterable<string>): Song {
  const wanted = new Set(ids)
  return song.tracks.filter((t) => wanted.has(t.id) && t.group !== undefined)
    .reduceRight((s, { id, group }) => moveTrack(s, id, s.tracks.findLastIndex((t) => t.group === group)), song)
}

/** Verschiebt eine Gruppe als Ganzes. `index`: Platz unter den übrigen Spuren, nie mitten in einer anderen Gruppe */
export function moveGroup(song: Song, id: string, index: number): Song {
  const members = membersOf(song, id)
  if (members.length === 0 || !Number.isFinite(index)) return song
  const rest = song.tracks.filter((t) => t.group !== id)
  const place = outside(rest, clamp(Math.round(index), 0, rest.length))
  return song.tracks[place] === members[0] ? song : { ...song, tracks: insert(rest, members, place) }
}

/** Eine Gruppe tauscht den Platz mit der Spur oder Gruppe daneben. */
export function stepGroup(song: Song, id: string, by: Direction): Song {
  const first = song.tracks.findIndex((t) => t.group === id)
  if (first < 0) return song
  const next = song.tracks[by < 0 ? first - 1 : first + membersOf(song, id).length]
  return next ? moveGroup(song, id, first + by * sizeOf(song, next)) : song
}
const sizeOf = (song: Song, { group }: Track) => (group === undefined ? 1 : membersOf(song, group).length)

/**
 * Eine Spur geht in der Liste einen Platz weiter: am Rand ihrer Gruppe hinaus, in eine offene Gruppe hinein, über eine
 * eingeklappte (`folded`) hinweg.
 */
export function stepTrack(song: Song, id: string, by: Direction, folded: ReadonlySet<string>): Song {
  const from = song.tracks.findIndex((t) => t.id === id)
  if (from < 0) return song
  const { group } = song.tracks[from]
  const next = song.tracks[from + by] as Track | undefined
  if (group !== undefined) return next?.group === group ? moveTrack(song, id, from + by, group) : moveTrack(song, id, from)
  if (!next) return song
  if (next.group === undefined || folded.has(next.group)) return moveTrack(song, id, from + by * sizeOf(song, next))
  return moveTrack(song, id, from, next.group)
}

/** Kopie der Gruppe mit allen Spuren direkt darunter, Regeln wie bei `duplicateTrack` */
export function duplicateGroup(song: Song, id: string, ghost = false): Song {
  const group = find(song, id)
  const members = membersOf(song, id)
  if (!group || members.length === 0) return song
  const copy = { ...group, id: newId(song), name: copyName(new Set(song.groups!.map((g) => g.name)), group.name) }
  const { patterns, tracks, ids } = copyTracks(song, members, ghost)
  const end = song.tracks.indexOf(members[members.length - 1]) + 1
  const all = insert(song.tracks, tracks.map((t) => inGroup(t, copy.id)), end)
  const next = { ...withTracks(song, all, [...song.groups!, moveSource(copy, ids)]), patterns }
  return withinLooseLimit(withinLimits(copyInMixes(next, ids, new Map([[id, copy.id]]), (x) => moveSource(x, ids))))
}

/** Löscht eine Gruppe mit ihren Spuren. */
export const deleteGroup = (song: Song, id: string): Song =>
  find(song, id) ? dropSources(withTracks(song, song.tracks.filter((t) => t.group !== id))) : song

/** IDs der Gruppen, die es vorher nicht gab */
export function addedGroups(before: Song, after: Song): string[] {
  const old = new Set(before.groups?.map((g) => g.id))
  return (after.groups ?? []).filter((g) => !old.has(g.id)).map((g) => g.id)
}
