// Spuren anlegen, ordnen und löschen als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe
// Song zurück, unberührte Spuren bleiben dieselben Objekte. Lautstärke, Stumm, Klang usw. stehen in studio/trackEdits.ts.
import type { AudioTrack, MidiTrack, Pattern, Song, Track } from "../types"
import { CUT, isCut } from "./arrange"
import { dropSources, moveSource } from "./dynamics"
import { inGroup, inside, outside, withTracks } from "./groupList"
import { mapSlots, patternsOf, withinLimits, withinLooseLimit } from "./limits"
import { copyInMixes, mixedTrackIds } from "./mixUpkeep"
import { clamp, freshIds, isMidi } from "./parts"
import { isStateId, STATE } from "./seamState"

/** Grenze aus backend/song_model_midi.py, in Zeichen, nicht in UTF-16-Einheiten */
const MAX_NAME = 120
export const COLOR = /^#[0-9a-f]{6}$/i
export const shortName = (name: string) => [...name].slice(0, MAX_NAME).join("")
/** Auch was nur noch ein Mix-Stand nennt und Auslöser von Seitenketten, die es nicht mehr gibt, zählen als vergeben: Eine neue Spur soll nichts erben. */
const freshTrackIds = (song: Song) => freshIds("t", [...song.tracks.map((t) => t.id), ...[...song.tracks, ...(song.groups ?? [])].flatMap((x) => x.sidechain?.source ?? []), ...mixedTrackIds(song)])

export interface NewTrack {
  kind: "midi" | "drums" | "audio"
  name?: string
  /** Platz in der Liste, sonst am Ende */
  index?: number
}

/** Neue leere Spur mit dem ersten Klang der mitgelieferten Klangbank. `drums` ist eine MIDI-Spur mit Schlagzeug. */
export function addTrack(song: Song, { kind, name = "", index = song.tracks.length }: NewTrack): Song {
  const base = {
    id: freshTrackIds(song)(), name: shortName(name), color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [],
  }
  const drums = kind === "drums"
  const track: Track = kind === "audio"
    ? { ...base, kind: "audio", role: "full", clips: [] } satisfies AudioTrack
    : {
        ...base, kind: "midi", role: drums ? "drums" : "other", transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [],
        instrument: { soundfont: "builtin", bank: 0, program: 0, drums, drum_map: "gm" },
      } satisfies MidiTrack
  return withinLimits({ ...song, tracks: insert(song.tracks, [track], outside(song.tracks, placeIn(song.tracks, index))) })
}

const placeIn = (tracks: Track[], index: number) => (Number.isFinite(index) ? clamp(Math.round(index), 0, tracks.length) : tracks.length)
export const insert = (tracks: Track[], added: Track[], place: number): Track[] => [...tracks.slice(0, place), ...added, ...tracks.slice(place)]

function patchTrack(song: Song, id: string, patch: Partial<Pick<Track, "name" | "color">>): Song {
  const track = song.tracks.find((t) => t.id === id)
  if (!track || (Object.keys(patch) as (keyof typeof patch)[]).every((k) => patch[k] === track[k])) return song
  return { ...song, tracks: song.tracks.map((t) => (t === track ? { ...t, ...patch } : t)) }
}

export const renameTrack = (song: Song, id: string, name: string): Song => patchTrack(song, id, { name: shortName(name) })

/** „#rrggbb“ oder `null` für die automatische Farbe. Andere Angaben ändern nichts. */
export const setTrackColor = (song: Song, id: string, color: string | null): Song =>
  color === null || COLOR.test(color) ? patchTrack(song, id, { color }) : song

/**
 * `index`: Platz in der Liste nach dem Verschieben, `group`: Gruppe, zu der die Spur danach gehört. Passt der Platz nicht
 * dazu, gilt der nächste passende.
 */
export function moveTrack(song: Song, id: string, index: number, group?: string): Song {
  const from = song.tracks.findIndex((t) => t.id === id)
  if (from < 0 || !Number.isFinite(index) || (group !== undefined && !song.groups?.some((g) => g.id === group))) return song
  const rest = song.tracks.filter((_, i) => i !== from)
  const wanted = placeIn(rest, index)
  const place = group === undefined ? outside(rest, wanted) : inside(rest, wanted, group)
  const track = inGroup(song.tracks[from], group)
  return place === from && track === song.tracks[from] ? song : withTracks(song, insert(rest, [track], place))
}

/**
 * Kopie mit Inhalt und allen Einstellungen direkt darunter, in derselben Gruppe. Sie bekommt eigene Patterns,
 * auch auf den Plätzen. Geister-Kopien innerhalb der Spur bleiben untereinander verbunden. `ghost`: Beide Spuren benutzen dieselben Patterns.
 * In den Mix-Ständen steht die Kopie so wie ihr Original dort: Sonst spielte sie nach dem Laden eines Standes anders als dieses.
 */
export function duplicateTrack(song: Song, id: string, ghost = false): Song {
  const index = song.tracks.findIndex((t) => t.id === id)
  if (index < 0) return song
  const { patterns, tracks, ids } = copyTracks(song, [song.tracks[index]], ghost)
  const next = { ...song, patterns, tracks: insert(song.tracks, tracks, index + 1) }
  return withinLooseLimit(withinLimits(copyInMixes(next, ids, new Map(), (x) => moveSource(x, ids))))
}

/** Kopien mehrerer Spuren, noch ohne Platz im Song. Was sich die Spuren teilen, teilen sich auch ihre Kopien.
 * Kommt der Auslöser einer Seitenkette mit, hört die Kopie auf dessen Kopie, sonst weiter auf das Original. `ids`: alte → neue ID */
export function copyTracks(song: Song, tracks: readonly Track[], ghost: boolean): { patterns: Song["patterns"]; tracks: Track[]; ids: ReadonlyMap<string, string> } {
  const taken = song.tracks.flatMap((t) => (isMidi(t) ? t.parts : t.clips).map((x) => x.id))
  const [block, clip, cut, state] = ["b", "c", CUT, STATE].map((prefix) => freshIds(prefix, taken))
  const withId = <T extends { id: string }>(item: T, plain: () => string): T => (
    { ...item, id: isCut(item.id) ? cut() : isStateId(item.id) ? state() : plain() })
  const newTrack = freshTrackIds(song)
  const newPattern = freshIds("p", Object.keys(song.patterns))
  const names = new Set(song.tracks.map((t) => t.name))
  const own = new Map<string, string>()
  if (!ghost) for (const t of tracks) for (const id of patternsOf(t)) if (!own.has(id)) own.set(id, newPattern())
  const target = (id: string) => own.get(id) ?? id
  const copies = tracks.map((track): Track => {
    const head = { id: newTrack(), name: copyName(names, track.name) }
    names.add(head.name)
    if (!isMidi(track)) return { ...track, ...head, clips: track.clips.map((c) => withId(c, clip)) }
    const parts = track.parts.map((p) => ({ ...withId(p, block), pattern_id: target(p.pattern_id) }))
    return { ...track, ...head, parts, ...(track.slots && { slots: mapSlots(track.slots, target) }) }
  })
  const ids = new Map(tracks.map((t, i) => [t.id, copies[i].id]))
  const added = [...own].map(([from, to]): [string, Pattern] => [to, { ...song.patterns[from] }])
  return { patterns: added.length > 0 ? { ...song.patterns, ...Object.fromEntries(added) } : song.patterns, tracks: copies.map((t) => moveSource(t, ids)), ids }
}

/** „Bass“ → „Bass 2“, „Bass 2“ → „Bass 3“. Ohne Namen bleibt es dabei. */
export function copyName(names: ReadonlySet<string>, name: string): string {
  if (!name) return name
  const stem = name.replace(/ \d{1,3}$/, "")
  for (let n = 2; ; n++) {
    const next = `${[...stem].slice(0, MAX_NAME - 5).join("")} ${n}`
    if (!names.has(next)) return next
  }
}

/** Löscht eine Spur, mit der letzten auch ihre Gruppe. Seitenketten, die sie auslöste, haben danach keinen Auslöser. Ihre Patterns bleiben wie bei `deleteParts`, bis `dropUnusedPatterns` aufräumt. */
export const deleteTrack = (song: Song, id: string): Song =>
  song.tracks.some((t) => t.id === id) ? dropSources(withTracks(song, song.tracks.filter((t) => t.id !== id))) : song

/** IDs der Spuren, die es vorher nicht gab, zum Auswählen nach Anlegen oder Duplizieren */
export function addedTracks(before: Song, after: Song): string[] {
  const old = new Set(before.tracks.map((t) => t.id))
  return after.tracks.filter((t) => !old.has(t.id)).map((t) => t.id)
}
