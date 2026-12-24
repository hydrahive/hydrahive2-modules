// Was als Vorlage hinausgeht: die hörbaren MIDI-Spuren im Loop-Bereich, sonst der ganze Song. Fassungen gehören nie dazu,
// Aufnahmen vom Mikrofon auch nicht: weder als Klang eines Pads noch als Auslöser einer Seitenkette.
import { isRecording } from "../../core/recording"
import { tempoClock } from "../../core/time"
import { tailSeconds } from "../../engine/returns"
import { activeChains } from "../../engine/sidechain"
import { audibleIds } from "../../engine/strip"
import type { Loop } from "../../engine/timeline"
import type { MidiTrack, Song, Track } from "../../types"

/** Vorgaben des Anbieters in Sekunden */
export const MIN_S = 3
export const MAX_S = 307
/** Ausklang nach dem letzten Takt des Songs. Mit Hall und Echo länger, aber nicht endlos: Sekunden kosten Platz in der Vorlage. */
const TAIL_S = 2
const MAX_TAIL_S = 10

export interface Template {
  song: Song
  from: number
  to: number
  tracks: number
  notes: boolean
  /** Es fehlen Aufnahmen vom Mikrofon, die sonst mitgegangen wären. */
  withoutRecordings: boolean
}

const without = <T extends { source_rel: string }>(places: Partial<Record<string, T>> | undefined) =>
  places && Object.fromEntries(Object.entries(places).filter(([, x]) => x && !isRecording(x.source_rel)))
/** Dieselbe Spur, wenn nichts darin vom Mikrofon stammt. Statt eines weggelassenen Pads klingt das Instrument der Spur. */
function withoutRecordings<T extends Track>(track: T): T {
  const files = track.kind === "midi" ? Object.values(track.pads ?? {}) : [...track.clips, ...Object.values(track.slots ?? {})]
  if (!files.some((x) => x && isRecording(x.source_rel))) return track
  return track.kind === "midi" ? { ...track, pads: without(track.pads) }
    : { ...track, clips: track.clips.filter((c) => !isRecording(c.source_rel)), slots: without(track.slots) }
}

export function templateOf(song: Song, loop: Loop | null): Template {
  const midi = song.tracks.filter((t): t is MidiTrack => t.kind === "midi")
  const audible = audibleIds(midi, song.groups)
  const tracks = midi.filter((t) => audible.has(t.id)).map((t): MidiTrack => ({ ...t, solo: false }))
  const clock = tempoClock(song.tempo_map)
  const last = tracks.reduce((end, t) => t.parts.reduce((e, p) => Math.max(e, p.tick_start + p.length), end), 0)
  const end = clock.toSeconds(last)
  const [from, to] = loop ? [clock.toSeconds(loop.from), clock.toSeconds(loop.to)] : [0, end > MAX_S ? end : Math.min(MAX_S, end + Math.min(MAX_TAIL_S, Math.max(TAIL_S, tailSeconds({ ...song, tracks }))))]
  const notes = tracks.some((t) => t.parts.some((p) => !p.mute && (song.patterns[p.pattern_id]?.notes.length ?? 0) > 0))
  // Stumm und Solo der Gruppen sind schon angewandt, Lautstärke, Panorama und ihre Kurven gehören in die Vorlage. Die Summe nicht: Durch
  // sie läuft auch die fertige Fassung noch.
  const groups = song.groups?.map((g) => ({ ...g, mute: false, solo: false }))
  // Stumme Auslöser einer Seitenkette gehen lautlos mit, sonst fehlte das Ausweichen in der Vorlage. Der Limiter bleibt draußen.
  const sources = new Set(activeChains(song).map((x) => x.source.id))
  const kept = sources.size === 0 ? tracks : song.tracks.flatMap((t) => tracks.find((x) => x.id === t.id) ?? (sources.has(t.id) ? [{ ...t, mute: true, solo: false }] : []))
  const clean = kept.map((t) => withoutRecordings(t))
  return { song: { ...song, groups, tracks: clean, master: { ...song.master, gain_db: 0, limiter: undefined, automation: undefined } }, from, to, tracks: tracks.length, notes, withoutRecordings: clean.some((t, i) => t !== kept[i]) }
}

export type Problem = "empty" | "short" | "long"
export const problemOf = ({ from, to, notes }: Template): Problem | null =>
  !notes ? "empty" : to - from < MIN_S ? "short" : to - from > MAX_S + 0.001 ? "long" : null
