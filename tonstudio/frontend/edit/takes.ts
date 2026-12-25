// Produzierte Fassungen als Audiospuren. Reine Funktionen für `useStudio.change`.
import type { AudioTrack, Clip, ProduceJob, Song } from "../types"
import { addTrack } from "./tracks"
import { freshIds } from "./parts"
import { withinLimits } from "./limits"

export interface NewTake {
  name: string
  source_rel: string
  /** Länge der Datei in Sekunden */
  duration: number
  /** Songstelle in Sekunden, an der die Vorlage begann */
  at: number
  /** So viel später als in der Vorlage klingt es in der Datei */
  late: number
}

/** Neue Spur ganz oben mit der Fassung. Sie steht auf Solo: So ist sie allein zu hören, und die eigenen Spuren bleiben, wie sie sind. */
export function addTake(song: Song, { name, source_rel, duration, at, late }: NewTake): Song {
  const start = at - late
  const clip: Clip = {
    id: freshIds("c", song.tracks.flatMap((t) => (t.kind === "audio" ? t.clips : t.parts).map((x) => x.id)))(),
    source_rel, t_start: Math.max(0, start), src_start: Math.max(0, -start), src_end: duration, gain_db: 0, fade_in: 0, fade_out: 0,
  }
  const next = addTrack(song, { kind: "audio", name, index: 0 })
  const old = new Set(song.tracks.map((t) => t.id))
  const track = next.tracks.find((t) => !old.has(t.id)) as AudioTrack
  return withinLimits(hearOnly({ ...next, tracks: next.tracks.map((t) => (t === track ? { ...track, clips: [clip] } : t)) }, track.id))
}

/** Nur diese Spur ist zu hören, mit `null` wieder die eigenen Spuren ohne Fassungen. */
export function hearOnly(song: Song, id: string | null): Song {
  const midiSolo = id === null && song.tracks.some((t) => t.kind === "audio")
  const tracks = song.tracks.map((t) => {
    const solo = t.id === id
    const mute = t.kind === "audio" ? (midiSolo ? true : solo ? false : t.mute) : t.mute
    return t.solo === solo && t.mute === mute ? t : { ...t, solo, mute }
  })
  const groups = song.groups?.some((g) => g.solo) ? song.groups.map((g) => (g.solo ? { ...g, solo: false } : g)) : song.groups
  return groups === song.groups && tracks.every((t, i) => t === song.tracks[i]) ? song : { ...song, tracks, ...(groups && { groups }) }
}

/** Spur, auf der die Fassung im Song liegt */
export const takeTrack = (song: Song | null, job: ProduceJob): string | undefined =>
  song?.tracks.find((t) => t.kind === "audio" && t.clips.some((c) => c.source_rel === job.result?.source_rel))?.id
