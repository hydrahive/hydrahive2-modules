// Hält die Mix-Stände passend, wenn sich der Song umbaut: Kurven wandern mit, Gelöschtes verschwindet, Kopien kommen dazu.
// Ändert sich nichts, kommt derselbe Song zurück. Angelegt und eingestellt werden Stände in mixes.ts.
import type { Song } from "../types"
import type { AutomationCurve } from "./automationModel"
import type { Sidechain } from "./dynamicsModel"
import type { Mix } from "./mixModel"

interface Channel {
  automation?: AutomationCurve[]
  sidechain?: Sidechain
}
type Entries<T> = Record<string, T>

/** Dasselbe Objekt, wenn sich kein Eintrag ändert und keiner wegfällt (`undefined`) */
function mapEntries<T>(entries: Entries<T>, edit: (entry: T, id: string) => T | undefined): Entries<T> {
  const old = Object.entries(entries)
  const next = old.flatMap(([id, entry]): [string, T][] => {
    const edited = edit(entry, id)
    return edited === undefined ? [] : [[id, edited]]
  })
  return next.length === old.length && next.every(([, entry], i) => entry === old[i][1]) ? entries : Object.fromEntries(next)
}

function editMixes(song: Song, edit: (mix: Mix) => Pick<Mix, "tracks" | "groups" | "master">): Song {
  if (!song.mixes) return song
  const mixes = song.mixes.map((mix) => {
    const { tracks, groups, master } = edit(mix)
    return tracks === mix.tracks && groups === mix.groups && master === mix.master ? mix : { ...mix, tracks, groups, master }
  })
  return mixes.every((mix, i) => mix === song.mixes![i]) ? song : { ...song, mixes }
}

/** Alle Kanalzüge und Summen in allen Ständen */
export const mixedChannels = (song: Song): Channel[] =>
  (song.mixes ?? []).flatMap((m) => [...Object.values(m.tracks), ...Object.values(m.groups), m.master])
/** Dieselbe Änderung an jedem von ihnen */
export const mapMixes = (song: Song, edit: <T extends Channel>(channel: T) => T): Song => editMixes(song, ({ tracks, groups, master }) => ({
  tracks: mapEntries(tracks, edit), groups: mapEntries(groups, edit), master: edit(master),
}))

/** Vergisst Spuren und Gruppen, die es nicht mehr gibt. Sonst erbte eine spätere mit derselben ID ihre Einstellungen. */
export function tidyMixes(song: Song): Song {
  if (!song.mixes) return song
  const tracks = new Set(song.tracks.map((t) => t.id))
  const groups = new Set(song.groups?.map((g) => g.id))
  return editMixes(song, (mix) => ({
    tracks: mapEntries(mix.tracks, (entry, id) => (tracks.has(id) ? entry : undefined)),
    groups: mapEntries(mix.groups, (entry, id) => (groups.has(id) ? entry : undefined)),
    master: mix.master,
  }))
}

type Ids = ReadonlyMap<string, string>
/** Kopien stehen in jedem Stand so wie ihr Original. Kennt ein Stand das Original nicht, kennt er auch die Kopie nicht. `edit`: letzter Schliff je Kopie */
export function copyInMixes(song: Song, trackIds: Ids, groupIds: Ids, edit: <T extends Channel>(channel: T) => T): Song {
  const withCopies = <T extends Channel>(entries: Entries<T>, ids: Ids): Entries<T> => {
    const added = [...ids].flatMap(([from, to]): [string, T][] => (Object.hasOwn(entries, from) ? [[to, edit(entries[from])]] : []))
    return added.length === 0 ? entries : { ...entries, ...Object.fromEntries(added) }
  }
  return editMixes(song, (mix) => ({ tracks: withCopies(mix.tracks, trackIds), groups: withCopies(mix.groups, groupIds), master: mix.master }))
}

/** IDs, die eine neue Spur oder Gruppe nicht bekommen darf, weil ein Stand sie noch nennt */
export const mixedTrackIds = (song: Song): string[] => (song.mixes ?? []).flatMap((m) => Object.keys(m.tracks)).concat(mixedChannels(song).flatMap((c) => c.sidechain?.source ?? []))
export const mixedGroupIds = (song: Song): string[] => (song.mixes ?? []).flatMap((m) => Object.keys(m.groups))
