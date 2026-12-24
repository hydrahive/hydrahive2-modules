// Audio-Clips schneiden, verschieben und blenden als reine Funktionen für `useStudio.change`, immer für mehrere zugleich. Alle
// Zeiten in Sekunden. Ändert sich nichts, kommt derselbe Song zurück, unberührte Spuren und Clips bleiben dieselben Objekte.
// Einfrieren gibt es nur bei MIDI-Spuren, gesperrte Clips also nicht. Grenzen wie `Clip` in backend/song_model.py.
import { tempoClock } from "../core/time"
import type { AudioTrack, Clip, Song } from "../types"
import { MAX_TICK, withinLimits } from "./limits"
import { clamp, freshIds } from "./parts"

export type ClipIds = readonly string[]
/** `tracks` zählt nur Audiospuren, MIDI-Spuren dazwischen werden übersprungen. */
export interface ClipShift {
  seconds: number
  tracks?: number
}
/** Länge einer Datei. `undefined`: noch nicht bekannt, dann lässt sich ein Clip nur kürzen. */
export type DurationOf = (source: string) => number | undefined

export const CLIP_GAIN = [-60, 24] as const
/** Kürzer wird ein Clip nie */
export const LEAST_S = 0.01
/** So nah liegen zwei Teile nahtlos aneinander, wie beim Umbau des Songablaufs */
export const SEAM_S = 1e-4

export const isAudio = (t: Song["tracks"][number]): t is AudioTrack => t.kind === "audio"
export const lengthOf = (c: Clip): number => c.src_end - c.src_start
export const clipEnd = (c: Clip): number => c.t_start + lengthOf(c)
export const clipIds = (song: Song): string[] => song.tracks.filter(isAudio).flatMap((t) => t.clips.map((c) => c.id))
export const chosenClips = (song: Song, ids: Iterable<string>): Clip[] => {
  const chosen = new Set(ids)
  return song.tracks.filter(isAudio).flatMap((t) => t.clips.filter((c) => chosen.has(c.id)))
}
/** IDs der Clips, die es vorher nicht gab */
export function addedClips(before: Song, after: Song): string[] {
  const old = new Set(clipIds(before))
  return clipIds(after).filter((id) => !old.has(id))
}
const near = (a: number, b: number) => Math.abs(a - b) <= SEAM_S
/** Setzt der zweite Clip denselben Klang ohne Lücke fort? */
export const seamless = (a: Clip, b: Clip): boolean => a.source_rel === b.source_rel && near(clipEnd(a), b.t_start) && near(a.src_end, b.src_start)

function withClips(song: Song, edit: (clips: Clip[], lane: number) => Clip[]): Song {
  let lane = 0
  let changed = false
  const tracks = song.tracks.map((t) => {
    if (!isAudio(t)) return t
    const clips = edit(t.clips, lane++)
    if (clips.length === t.clips.length && clips.every((c, i) => c === t.clips[i])) return t
    changed = true
    return { ...t, clips }
  })
  return changed ? { ...song, tracks } : song
}
function eachClip(song: Song, ids: ClipIds, edit: (clip: Clip) => Clip[]): Song {
  const chosen = new Set(ids)
  return withClips(song, (clips) => clips.flatMap((c) => (chosen.has(c.id) ? edit(c) : [c])))
}
/** Geänderter Clip. Beide Blenden zusammen passen danach immer hinein, die vordere geht vor. */
function patched(clip: Clip, patch: Partial<Clip>): Clip {
  if ((Object.keys(patch) as (keyof Clip)[]).every((k) => patch[k] === clip[k])) return clip
  const next = { ...clip, ...patch }
  const fade_in = clamp(next.fade_in, 0, lengthOf(next))
  return { ...next, fade_in, fade_out: clamp(next.fade_out, 0, lengthOf(next) - fade_in) }
}
const freshClipIds = (song: Song) => freshIds("c", song.tracks.flatMap((t) => (isAudio(t) ? t.clips : t.parts).map((x) => x.id)))

/** Die Gruppe bleibt zusammen: Stößt ein Clip an den Rand, halten alle an. */
function limited(song: Song, ids: ClipIds, { seconds, tracks = 0 }: ClipShift): Required<ClipShift> | null {
  const chosen = new Set(ids)
  const lanes = song.tracks.filter(isAudio)
  const group = lanes.flatMap((t, lane) => t.clips.filter((c) => chosen.has(c.id)).map((clip) => ({ clip, lane })))
  if (group.length === 0 || !Number.isFinite(seconds) || !Number.isFinite(tracks)) return null
  const first = Math.min(...group.map((g) => g.clip.t_start)), last = Math.max(...group.map((g) => clipEnd(g.clip)))
  const rows = group.map((g) => g.lane)
  return {
    seconds: clamp(seconds, -first, Math.max(0, tempoClock(song.tempo_map).toSeconds(MAX_TICK) - last)),
    tracks: clamp(Math.round(tracks), -Math.min(...rows), lanes.length - 1 - Math.max(...rows)),
  }
}

export function moveClips(song: Song, ids: ClipIds, by: ClipShift): Song {
  const shift = limited(song, ids, by)
  if (!shift || (shift.seconds === 0 && shift.tracks === 0)) return song
  const { seconds, tracks } = shift
  const move = (c: Clip): Clip => (seconds === 0 ? c : { ...c, t_start: Math.max(0, c.t_start + seconds) })
  if (tracks === 0) return eachClip(song, ids, (c) => [move(c)])
  const chosen = new Set(ids)
  const lanes = song.tracks.filter(isAudio).map((t) => t.clips.filter((c) => chosen.has(c.id)).map(move))
  return withClips(song, (clips, lane) => {
    const come = lanes[lane - tracks] ?? [], stay = clips.filter((c) => !chosen.has(c.id))
    return come.length === 0 && stay.length === clips.length ? clips : [...stay, ...come]
  })
}

/** Kopien an verschobener Stelle, mit neuen IDs. Der Klang selbst bleibt dieselbe Datei. */
export function copyClips(song: Song, ids: ClipIds, by: ClipShift): Song {
  const shift = limited(song, ids, by)
  if (!shift) return song
  const chosen = new Set(ids), newId = freshClipIds(song)
  const lanes = song.tracks.filter(isAudio).map((t) => t.clips.filter((c) => chosen.has(c.id)).map((c): Clip => ({ ...c, id: newId(), t_start: Math.max(0, c.t_start + shift.seconds) })))
  return withinLimits(withClips(song, (clips, lane) => {
    const come = lanes[lane - shift.tracks] ?? []
    return come.length === 0 ? clips : [...clips, ...come]
  }))
}
/** Kopien direkt hinter der Auswahl */
export function doubleClips(song: Song, ids: ClipIds): Song {
  const all = chosenClips(song, ids)
  return all.length === 0 ? song : copyClips(song, ids, { seconds: Math.max(...all.map(clipEnd)) - Math.min(...all.map((c) => c.t_start)) })
}
export const deleteClips = (song: Song, ids: ClipIds): Song => eachClip(song, ids, () => [])

/** Der Anfang rückt um `seconds`, der Klang bleibt an seiner Stelle. Jeder Clip hält an seiner eigenen Grenze. */
export function trimStart(song: Song, ids: ClipIds, seconds: number, least = LEAST_S): Song {
  if (!Number.isFinite(seconds)) return song
  return eachClip(song, ids, (c) => {
    const by = clamp(seconds, -Math.min(c.src_start, c.t_start), Math.max(0, lengthOf(c) - Math.max(LEAST_S, least)))
    return [patched(c, { t_start: c.t_start + by, src_start: c.src_start + by })]
  })
}
/** Das Ende rückt um `seconds`, nie über die Datei hinaus. */
export function trimEnd(song: Song, ids: ClipIds, seconds: number, durationOf: DurationOf, least = LEAST_S): Song {
  if (!Number.isFinite(seconds)) return song
  return eachClip(song, ids, (c) => {
    const room = Math.max(0, (durationOf(c.source_rel) ?? c.src_end) - c.src_end)
    return [patched(c, { src_end: c.src_end + clamp(seconds, -Math.max(0, lengthOf(c) - Math.max(LEAST_S, least)), room) })]
  })
}

/** Teilt an einer Songstelle. Liegt sie in einer Blende, endet diese am Schnitt: Halbe Blenden kennt das Format nicht. */
export function splitClips(song: Song, ids: ClipIds, second: number): Song {
  const newId = freshClipIds(song)
  return withinLimits(eachClip(song, ids, (c) => {
    const at = c.src_start + second - c.t_start
    if (!(at - c.src_start >= LEAST_S && c.src_end - at >= LEAST_S)) return [c]
    return [patched(c, { src_end: at, fade_out: 0 }), patched(c, { id: newId(), t_start: second, src_start: at, fade_in: 0 })]
  }))
}
/** Klebt nahtlose Teile derselben Datei mit gleicher Lautstärke zusammen. Blenden an der Naht fallen weg. */
export function glueClips(song: Song, ids: ClipIds): Song {
  const chosen = new Set(ids)
  return withClips(song, (clips) => {
    const joined = new Map<Clip, Clip | null>()
    let left: Clip | undefined, whole: Clip | undefined
    for (const c of clips.filter((x) => chosen.has(x.id)).sort((a, b) => a.t_start - b.t_start)) {
      if (left && whole && seamless(whole, c) && whole.gain_db === c.gain_db) {
        whole = patched(whole, { src_end: c.src_end, fade_out: c.fade_out })
        joined.set(left, whole).set(c, null)
      } else left = whole = c
    }
    return joined.size === 0 ? clips : clips.flatMap((c) => joined.get(c) ?? (joined.get(c) === null ? [] : [c]))
  })
}

export const setClipGain = (song: Song, ids: ClipIds, db: number): Song =>
  Number.isFinite(db) ? eachClip(song, ids, (c) => [patched(c, { gain_db: Math.round(clamp(db, ...CLIP_GAIN) * 10) / 10 || 0 })]) : song
export const stepClipGain = (song: Song, ids: ClipIds, by: number): Song =>
  Number.isFinite(by) ? eachClip(song, ids, (c) => [patched(c, { gain_db: Math.round(clamp(c.gain_db + by, ...CLIP_GAIN) * 10) / 10 || 0 })]) : song
/** Länge einer Blende. Die andere bleibt, wie sie ist, und begrenzt sie. */
export const setFade = (song: Song, ids: ClipIds, side: "fade_in" | "fade_out", seconds: number): Song => (Number.isFinite(seconds)
  ? eachClip(song, ids, (c) => [patched(c, { [side]: clamp(seconds, 0, Math.max(0, lengthOf(c) - c[side === "fade_in" ? "fade_out" : "fade_in"])) })]) : song)

/** Blendet überlappende Nachbarn einer Spur ineinander, wenn einer von beiden gewählt ist. Liegt einer ganz im anderen, geht es nicht. */
export function crossfadeClips(song: Song, ids: ClipIds): Song {
  const chosen = new Set(ids)
  return withClips(song, (clips) => {
    const now = new Map(clips.map((c) => [c.id, c]))
    const sorted = [...clips].sort((a, b) => a.t_start - b.t_start)
    sorted.slice(1).forEach(({ id }, i) => {
      const [a, b] = [now.get(sorted[i].id)!, now.get(id)!]
      const overlap = clipEnd(a) - b.t_start
      if ((!chosen.has(a.id) && !chosen.has(id)) || overlap < LEAST_S || clipEnd(b) <= clipEnd(a) || b.t_start <= a.t_start) return
      // Blendet der linke selbst gerade aus seinem Vorgänger ein, müssen beide Blenden in ihn passen. Sonst spränge dort der Pegel.
      const before = i > 0 && clipEnd(now.get(sorted[i - 1].id)!) - a.t_start >= LEAST_S
      if (before && a.fade_in + overlap > lengthOf(a) + SEAM_S) return
      now.set(a.id, patched(a, { fade_in: Math.min(a.fade_in, lengthOf(a) - overlap), fade_out: overlap }))
      now.set(id, patched(b, { fade_in: overlap }))
    })
    return clips.map((c) => now.get(c.id)!)
  })
}

export interface PastedClip {
  clip: Clip
  trackId: string
}
/** Fügt Clips ab einer Songstelle ein, jeden auf seiner alten Spur. Gibt es sie nicht mehr, auf der ersten Audiospur. */
export function pasteClips(song: Song, items: readonly PastedClip[], second: number): Song {
  const lanes = song.tracks.filter(isAudio)
  if (items.length === 0 || lanes.length === 0 || !(second >= 0)) return song
  const newId = freshClipIds(song), first = Math.min(...items.map((x) => x.clip.t_start))
  const placed = items.map(({ clip, trackId }) => ({ lane: Math.max(0, lanes.findIndex((t) => t.id === trackId)), clip: { ...clip, id: newId(), t_start: second + clip.t_start - first } }))
  return withinLimits(withClips(song, (clips, lane) => { const come = placed.filter((p) => p.lane === lane); return come.length === 0 ? clips : [...clips, ...come.map((p) => p.clip)] }))
}
