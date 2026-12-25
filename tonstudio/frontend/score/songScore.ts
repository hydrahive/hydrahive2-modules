// Song → MusicXML, für eine Spur oder als Partitur aller MIDI-Spuren. Blöcke, Wiederholungen und Beats sind ausgeschrieben wie bei
// Wiedergabe und MIDI-Export. Der Song wird nur gelesen. Reine Funktionen.
import { Budget, placeTrack } from "../core/place"
import type { NoteSet } from "../edit/noteList"
import type { MidiTrack, Note, Section, Song } from "../types"
import { scoreBars, type ScoreBar } from "./bars"
import { writeDrums } from "./drumVoices"
import { fitNotes } from "./fit"
import { headsOnPage, type ScoreHead } from "./heads"
import { songMarks } from "./marks"
import { measuresXml, type Staff } from "./measures"
import { singleNotes, smoothNotes, type ScoreNote, type SmoothGrid } from "./smooth"
import { clefsFor, guessTonality, SPLIT_PITCH, tonalityOf, type Tonality } from "./spelling"
import { scoreFile, type FileInfo } from "./scoreFile"
import type { StaffInfo } from "./staves"
import { writeStaff } from "./voices"
import { el, leaf } from "./xml"

export interface ScoreOptions {
  /** Nur diese Spur, `null`: alle MIDI-Spuren mit Noten */
  trackId: string | null
  /** Raster zum Glätten, `null`: so genau, wie es sich schreiben lässt */
  grid: SmoothGrid | null
  /** Gilt nur, wenn der Song keine Tonart hat. `null`: aus den Noten geraten */
  tonality?: Tonality | null
  /** Ein leerer Takt mehr hinter dem Songende, damit der Stift weiterschreiben kann */
  spare?: boolean
  /** Diese Spur steht auch ohne Noten in der Partitur */
  also?: string
  /** Namen für Spuren und Abschnitte ohne eigenen */
  trackName?: (track: MidiTrack) => string
  sectionName?: (section: Section) => string
}
export interface SongScore {
  /** Der ganze Song. Wird bei jedem Lesen neu geschrieben. */
  readonly xml: string
  /** Der Stand des Songs, aus dem es entstand */
  song: Song
  /** Raster, mit dem geglättet wurde */
  grid: SmoothGrid | null
  /** Nur die Takte `from` bis vor `to`, gezählt ab 0, als eigenes Blatt */
  write(from: number, to: number): string
  /** Der ganze Song als Datei für andere Notenprogramme */
  file(info: FileInfo): string
  /** Die Systeme von oben, über alle Spuren */
  staves: StaffInfo[]
  /** Die Notenköpfe derselben Takte, nach der Kennung aus heads.ts */
  heads(from: number, to: number): Map<string, ScoreHead>
  /** So viele Noten und Pausen stehen in jedem Takt, über alle Systeme. Danach richtet sich die Größe der Blätter. */
  weights: number[]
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

/** Was von einer Spur erklingt und sich schreiben lässt, mit Herkunft */
const sounding = (patterns: Song["patterns"], track: MidiTrack, budget: Budget): ScoreNote[] => placeTrack(patterns, track, budget).notes
  .filter((n) => n.pitch >= 0 && n.pitch <= 127 && n.end > n.start).map(({ start, end, pitch, note, part }) => ({ start, end, pitch, sources: [{ note, part }] }))

function tidy(notes: readonly ScoreNote[], bars: readonly ScoreBar[], grid: SmoothGrid | null): ScoreNote[] {
  const inside = notes.filter((n) => n.start < bars[bars.length - 1].end)
  return grid ? smoothNotes(inside, bars, grid) : singleNotes(inside)
}

/**
 * Welche dieser Noten eines Patterns auf dem Blatt stehen, gerechnet mit dem Song, wie er jetzt ist. Es fehlen ausgewürfelte und stumme,
 * solche hinter dem Blockende und was das Glätten über das Ende schiebt.
 */
export function shownNotes(song: Song, { trackIds, bars, grid }: Pick<SongScore, "trackIds" | "bars" | "grid">, patternId: string, chosen: NoteSet): Set<Note> {
  const out = new Set<Note>(), pattern = song.patterns[patternId]
  if (!pattern || chosen.size === 0) return out
  const only = { [patternId]: { ...pattern, notes: pattern.notes.filter((n) => chosen.has(n)), events: [] } }, budget = new Budget()
  for (const track of song.tracks) {
    if (track.kind !== "midi" || !trackIds.includes(track.id)) continue
    const parts = track.parts.filter((p) => p.pattern_id === patternId)
    for (const { sources = [] } of tidy(sounding(only, { ...track, parts }, budget), bars, grid)) for (const { note } of sources) out.add(note)
  }
  return out
}

/** `null`: Es gibt keine MIDI-Spur, oder `trackId` ist keine. */
export function songToScore(song: Song, { trackId, grid, tonality: wanted = null, spare = false, also, trackName = (t) => t.name, sectionName = (s) => s.name || s.kind }: ScoreOptions): SongScore | null {
  const midi = song.tracks.filter((t): t is MidiTrack => t.kind === "midi"), asked = trackId === null ? midi : midi.filter((t) => t.id === trackId)
  if (asked.length === 0) return null
  const budget = new Budget()
  const placed = asked.map((track) => ({ track, notes: sounding(song.patterns, track, budget) }))
  const heard = placed.filter((p) => p.notes.length > 0 || p.track.id === also), chosen = heard.length > 0 ? heard : placed.slice(0, 1)
  // Auch eine einzelne Spur reicht bis zum Ende des Songs, dann passt der Abspielstrich überall.
  const end = midi.reduce((most, t) => t.parts.reduce((m, p) => Math.max(m, p.tick_start + p.length), most), 0)
  const exact = scoreBars(song.signature_map, end), { bars, cut } = spare ? scoreBars(song.signature_map, exact.bars[exact.bars.length - 1].end + 1) : exact
  const parts = chosen.map(({ track, notes }) => {
    return { track, notes: tidy(notes, bars, grid) }
  })
  const own = tonalityOf(song.key), pitched = parts.filter((p) => !p.track.instrument.drums).flatMap((p) => p.notes)
  const tonality = own ?? wanted ?? guessTonality(pitched), marks = songMarks(song, bars, sectionName)
  let count = 0
  const written = parts.map(({ track, notes }, i) => {
    const { drums } = track.instrument, fit = fitNotes(notes, bars)
    count += fit.notes.length
    const staff = (list: readonly ScoreNote[], clef: Staff["clef"]): Staff => ({ clef, bars: writeStaff(list, bars, fit.triplets) })
    const clefs = drums ? [PERCUSSION] : clefsFor(fit.notes)
    const staves = drums ? [{ clef: PERCUSSION, bars: writeDrums(fit.notes, bars, fit.triplets) }]
      : clefs.length === 1 ? [staff(fit.notes, clefs[0])] : [staff(fit.notes.filter((n) => n.pitch >= SPLIT_PITCH), clefs[0]), staff(fit.notes.filter((n) => n.pitch < SPLIT_PITCH), clefs[1])]
    return { track, name: trackName(track), trackId: track.id, drums, staves, tonality: drums ? null : tonality, marks: i === 0 ? marks : [] }
  })
  /** Ist der Song gekürzt, geht er weiter. Der leere Takt für den Stift steht hinter dem Schlussstrich. */
  const last = cut ? null : exact.bars.length - 1
  const list = written.map(({ name }, i) => el("score-part", leaf("part-name", name), { id: `P${i + 1}` }))
  const write = (from: number, to: number) => {
    const body = written.map((p, i) => el("part", measuresXml(bars, p.staves, p.tonality, p.marks, { from, to, last }), { id: `P${i + 1}` }))
    return `<?xml version="1.0" encoding="UTF-8"?>\n${el("score-partwise", [el("work", leaf("work-title", song.title)), el("part-list", list), ...body], { version: "4.0" })}`
  }
  const weights = bars.map((_, i) => written.reduce((sum, p) => p.staves.reduce((n, s) => s.bars[i].reduce((m, voice) => m + voice.length, n), sum), 0))
  const heads = (from: number, to: number) => headsOnPage(written, from, to)
  return { get xml() { return write(0, bars.length) }, song, grid, file: (info) => scoreFile(song.title, bars, written, last, info), staves: written.flatMap((p) => p.staves.map(({ clef }) => ({ trackId: p.trackId, drums: p.drums, clef }))), write, heads, weights, bars, tonality, tonalityFrom: own ? "song" : wanted ? "chosen" : "guessed", trackIds: parts.map((p) => p.track.id), notes: count, cut }
}
