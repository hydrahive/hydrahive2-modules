// Song → MusicXML, für eine Spur oder als Partitur aller MIDI-Spuren. Blöcke, Wiederholungen und Beats sind ausgeschrieben wie bei
// Wiedergabe und MIDI-Export. Der Song wird nur gelesen. Reine Funktionen.
import { Budget, placeTrack } from "../core/place"
import type { MidiTrack, Section, Song } from "../types"
import { scoreBars, type ScoreBar } from "./bars"
import { drumHits } from "./drums"
import { fitNotes } from "./fit"
import { songMarks } from "./marks"
import { measuresXml, type Staff } from "./measures"
import { singleNotes, smoothNotes, type ScoreNote, type SmoothGrid } from "./smooth"
import { clefsFor, guessTonality, SPLIT_PITCH, tonalityOf, type Tonality } from "./spelling"
import { writeStaff } from "./voices"
import { el, leaf } from "./xml"

export interface ScoreOptions {
  /** Nur diese Spur, `null`: alle MIDI-Spuren mit Noten */
  trackId: string | null
  /** Raster zum Glätten, `null`: so genau, wie es sich schreiben lässt */
  grid: SmoothGrid | null
  /** Gilt nur, wenn der Song keine Tonart hat. `null`: aus den Noten geraten */
  tonality?: Tonality | null
  /** Namen für Spuren und Abschnitte ohne eigenen */
  trackName?: (track: MidiTrack) => string
  sectionName?: (section: Section) => string
}
export interface SongScore {
  xml: string
  /** Zu jedem geschriebenen Takt seine Lage im Song. `toSheet` und `toSong` rechnen um. */
  bars: ScoreBar[]
  tonality: Tonality
  /** `song`: aus dem Song, `chosen`: aus den Optionen, `guessed`: geraten */
  tonalityFrom: "song" | "chosen" | "guessed"
  trackIds: string[]
  /** So viele Anschläge stehen auf dem Blatt */
  notes: number
  /** Der Song hat mehr Takte, als wir schreiben. */
  cut: boolean
}

const PERCUSSION = { sign: "percussion", line: 3, octave: 0 } as const

/** `null`: Es gibt keine MIDI-Spur, oder `trackId` ist keine. */
export function songToScore(song: Song, { trackId, grid, tonality: wanted = null, trackName = (t) => t.name, sectionName = (s) => s.name || s.kind }: ScoreOptions): SongScore | null {
  const midi = song.tracks.filter((t): t is MidiTrack => t.kind === "midi"), asked = trackId === null ? midi : midi.filter((t) => t.id === trackId)
  if (asked.length === 0) return null
  const budget = new Budget()
  const placed = asked.map((track) => ({ track, notes: placeTrack(song.patterns, track, budget).notes.filter((n) => n.pitch >= 0 && n.pitch <= 127 && n.end > n.start) }))
  const heard = placed.filter((p) => p.notes.length > 0), chosen = heard.length > 0 ? heard : placed.slice(0, 1)
  // Auch eine einzelne Spur reicht bis zum Ende des Songs, dann passt der Abspielstrich überall.
  const end = midi.reduce((most, t) => t.parts.reduce((m, p) => Math.max(m, p.tick_start + p.length), most), 0)
  const { bars, cut } = scoreBars(song.signature_map, end), last = bars[bars.length - 1].end
  const parts = chosen.map(({ track, notes }) => {
    const inside = notes.filter((n) => n.start < last)
    return { track, notes: grid ? smoothNotes(inside, bars, grid) : singleNotes(inside) }
  })
  const own = tonalityOf(song.key), pitched = parts.filter((p) => !p.track.instrument.drums).flatMap((p) => p.notes)
  const tonality = own ?? wanted ?? guessTonality(pitched), marks = songMarks(song, bars, sectionName)
  let count = 0
  const written = parts.map(({ track, notes }, i) => {
    const { drums } = track.instrument, fit = fitNotes(notes, bars)
    count += fit.notes.length
    const staff = (list: readonly ScoreNote[], clef: Staff["clef"]): Staff => ({ clef, bars: writeStaff(list, bars, fit.triplets) })
    const clefs = drums ? [PERCUSSION] : clefsFor(fit.notes)
    const staves = drums ? [staff(drumHits(fit.notes, bars, fit.triplets), PERCUSSION)]
      : clefs.length === 1 ? [staff(fit.notes, clefs[0])] : [staff(fit.notes.filter((n) => n.pitch >= SPLIT_PITCH), clefs[0]), staff(fit.notes.filter((n) => n.pitch < SPLIT_PITCH), clefs[1])]
    return el("part", measuresXml(bars, staves, drums ? null : tonality, i === 0 ? marks : []), { id: `P${i + 1}` })
  })
  const list = parts.map(({ track }, i) => el("score-part", leaf("part-name", trackName(track)), { id: `P${i + 1}` }))
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${el("score-partwise", [el("work", leaf("work-title", song.title)), el("part-list", list), ...written], { version: "4.0" })}`
  return { xml, bars, tonality, tonalityFrom: own ? "song" : wanted ? "chosen" : "guessed", trackIds: parts.map((p) => p.track.id), notes: count, cut }
}
