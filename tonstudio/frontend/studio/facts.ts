// Angaben zum Song für die Anzeige. Reine Funktionen.
import { curvesEnd } from "../edit/automationLine"
import { tempoClock } from "../core/time"
import { patternsOf } from "../edit/limits"
import type { MidiTrack, Song, Track } from "../types"

export const TRACK_COLORS = ["#69d7ff", "#a78bfa", "#f472b6", "#fbbf24", "#34d399", "#fb923c", "#60a5fa", "#e879f9"]

/** Eigene Farbe der Spur, sonst eine nach ihrer Stelle */
export const trackColor = (track: Track, index: number) => track.color ?? TRACK_COLORS[index % TRACK_COLORS.length]

/** Noten in den Patterns der Spur, auch auf ihren Plätzen. Ein mehrfach benutztes Pattern zählt einmal. */
export function noteCount(patterns: Song["patterns"], track: MidiTrack): number {
  return [...new Set(patternsOf(track))].reduce((n, id) => n + (patterns[id]?.notes.length ?? 0), 0)
}

/** So weit reicht die Wiedergabe: Ende des letzten Blocks oder Clips, mit einer Kurve, die danach noch ausblendet, deren Ende */
export function playEnd(song: Song): number {
  const end = songEnd(song)
  return end > 0 ? Math.max(end, curvesEnd(song)) : 0
}

/** Ende des letzten Blocks oder Clips in Ticks */
export function songEnd(song: Song): number {
  const clock = song.tracks.some((t) => t.kind === "audio") ? tempoClock(song.tempo_map) : null
  return song.tracks.reduce((end, t) => (t.kind === "midi"
    ? t.parts.reduce((e, p) => Math.max(e, p.tick_start + p.length), end)
    : t.clips.reduce((e, c) => Math.max(e, Math.ceil(clock!.toTicks(c.t_start + c.src_end - c.src_start))), end)), 0)
}

/** Ende des letzten Blocks oder Clips in Sekunden */
export function songSeconds(song: Song): number {
  const clock = tempoClock(song.tempo_map)
  return song.tracks.reduce((end, t) => (t.kind === "midi"
    ? t.parts.reduce((e, p) => Math.max(e, clock.toSeconds(p.tick_start + p.length)), end)
    : t.clips.reduce((e, c) => Math.max(e, c.t_start + c.src_end - c.src_start), end)), 0)
}

/** Dateiname für „MIDI sichern“, auf jedem Betriebssystem erlaubt. Titel und Spurnamen können Fremdtext sein. */
export function midiFileName(title: string, trackName?: string): string {
  const clean = (s: string) => [...s
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")].slice(0, 80).join("").replace(/^[. ]+|[. ]+$/g, "")
  const parts = [clean(title) || "Song", ...(trackName === undefined ? [] : [clean(trackName) || "Spur"])]
  return `${parts.join(" - ")}.mid`
}
