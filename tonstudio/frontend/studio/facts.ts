// Angaben zum Song für die Anzeige. Reine Funktionen.
import { tempoClock } from "../core/time"
import { GM_NAMES } from "../midi/gm"
import type { MidiTrack, Song, Track } from "../types"

const COLORS = ["#69d7ff", "#a78bfa", "#f472b6", "#fbbf24", "#34d399", "#fb923c", "#60a5fa", "#e879f9"]

/** Eigene Farbe der Spur, sonst eine nach ihrer Stelle */
export const trackColor = (track: Track, index: number) => track.color ?? COLORS[index % COLORS.length]

/** Noten in den Patterns der Spur. Ein mehrfach benutztes Pattern zählt einmal. */
export function noteCount(patterns: Song["patterns"], track: MidiTrack): number {
  return [...new Set(track.parts.map((p) => p.pattern_id))].reduce((n, id) => n + (patterns[id]?.notes.length ?? 0), 0)
}

/** Name nach General MIDI, `null` bei Schlagzeug und eigenen Klangbänken: Dort passt die Nummer nicht zum Namen. */
export function gmName({ instrument }: MidiTrack): string | null {
  return instrument.drums || instrument.soundfont !== "builtin" ? null : (GM_NAMES[instrument.program] ?? null)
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
