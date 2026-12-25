// Baut aus einer Vorlage einen ganzen Song, wie ihn `tonstudioApi.importSong` annimmt. Kein Zufall: Dieselbe Vorlage ergibt immer
// denselben Song. Abschnitte bleiben ohne Namen, dann zeigt die Oberfläche ihre Art in der eingestellten Sprache.
import { beatPattern, type BeatId } from "../beats/startBeats"
import { fill } from "../edit/beat"
import type { MidiTrack, Part, Pattern, Section, SongDraft } from "../types"
import { BAR, barsOf, bassPattern, chordPattern, chordsOf, melodyPattern } from "./notation"

/** Schlagzeug in einem Abschnitt. `only`: nur diese Instrumente, `fill`: Startwert für einen Füller am Ende */
export interface Beat {
  beat: BeatId
  only?: readonly number[]
  fill?: number
}
interface TrackBase {
  id: string
  name: string
  /** GM-Klang, ab 0 gezählt wie im Song-Format */
  program: number
  gain_db: number
  pan: number
  /** Anteil für den Hall, 0 bis 1 */
  reverb: number
  velocity_offset?: number
}
/** `low`: tiefster Ton der Lage. Die Schreibweise je Art steht in notation.ts. */
export type TemplateTrack = TrackBase & ({ part: "drums" | "melody" } | { part: "bass" | "chords"; low: number })

export interface TemplateSection {
  kind: Section["kind"]
  chords: string
  /** So oft erklingt die Akkordfolge, sonst einmal */
  times?: number
  /** Spur → was sie spielt. Wer fehlt, schweigt. */
  play: Readonly<Record<string, string | Beat>>
}
export interface Template {
  bpm: number
  key: string
  /** Lautstärke der Summe. Von Hand nach Messung gesetzt: Die Spitzen liegen bei −2 bis −4 dBFS, ein Limiter ist nicht nötig. */
  master_db: number
  /** Wie `Pattern.grid.swing`, für Bass, Akkorde und Melodie. Die Beats bringen ihren eigenen mit, beide sollten gleich sein. */
  swing?: number
  tracks: readonly TemplateTrack[]
  sections: readonly TemplateSection[]
  /** So viele Takte lang wird der Song am Ende leiser */
  fadeBars?: number
}

const sectionBars = ({ chords, times = 1 }: TemplateSection) => barsOf(chords) * times
export const templateBars = ({ sections }: Template): number => sections.reduce((n, s) => n + sectionBars(s), 0)

function drums({ beat, only }: Beat): Pattern {
  const pattern = beatPattern(beat, "")
  return only ? { ...pattern, notes: pattern.notes.filter((n) => only.includes(n[2])) } : pattern
}

function notes(track: TemplateTrack, what: string | Beat, chords: string): Pattern {
  if (typeof what !== "string") {
    if (track.part !== "drums") throw new Error(`${track.id} ist kein Schlagzeug`)
    return drums(what)
  }
  if (track.part === "bass") return bassPattern("", chords, what, track.low)
  if (track.part === "chords") return chordPattern("", chords, what, track.low)
  if (track.part === "melody") return melodyPattern("", what)
  throw new Error(`${track.id} braucht einen Beat`)
}

/** Der Titel kommt vom Aufrufer, er hängt an der Sprache. Eine Vorlage enthält als Text nur die Namen ihrer Spuren. */
export function buildSong(template: Template, title: string): SongDraft {
  const { bpm, key, master_db, swing = 0, fadeBars = 0 } = template
  const patterns: Record<string, Pattern> = {}
  const known = new Map<string, string>()
  /** Gleicher Inhalt auf derselben Spur teilt sich ein Pattern: Eine Änderung wirkt dann überall. */
  const keep = (track: TemplateTrack, pattern: Pattern): string => {
    const content = `${track.id} ${JSON.stringify(pattern)}`
    let id = known.get(content)
    if (id === undefined) {
      known.set(content, id = `p${known.size + 1}`)
      const count = [...known.keys()].filter((k) => k.startsWith(`${track.id} `)).length
      patterns[id] = { ...pattern, name: `${track.name} ${count}` }
    }
    return id
  }

  let at = 0
  const placed = template.sections.map((section) => {
    const start = at
    at += sectionBars(section) * BAR
    return { section, start, length: at - start }
  })
  let parts = 0
  const tracks = template.tracks.map((track): MidiTrack => {
    const blocks: Part[] = []
    const add = (pattern: Pattern, tick_start: number, length: number) =>
      blocks.push({ id: `b${++parts}`, pattern_id: keep(track, pattern), tick_start, length, offset: 0, mute: false })
    for (const { section, start, length } of placed) {
      const what = section.play[track.id]
      if (what === undefined) continue
      const plainNotes = notes(track, what, section.chords)
      const pattern = track.part === "drums" ? plainNotes : { ...plainNotes, grid: { ...plainNotes.grid, swing } }
      if (length % pattern.length !== 0) throw new Error(`${track.id}: Das Pattern geht im Abschnitt ${section.kind} nicht auf`)
      const seed = typeof what === "string" ? undefined : what.fill
      const plain = seed === undefined ? length : length - pattern.length
      if (plain > 0) add(pattern, start, plain)
      if (seed !== undefined) add({ ...pattern, notes: [...fill(pattern, seed).notes] }, start + plain, pattern.length)
    }
    const { id, name, part, program, gain_db, pan, reverb, velocity_offset = 0 } = track
    return {
      id, name, kind: "midi", role: part === "drums" || part === "bass" ? part : "other", color: null, gain_db, pan, mute: false, solo: false, inserts: [],
      sends: reverb > 0 ? { reverb } : {}, automation: [], transpose: 0, velocity_offset, delay_ms: 0, parts: blocks,
      instrument: { soundfont: "builtin", bank: 0, program, drums: part === "drums", drum_map: "gm" },
    }
  })
  const chords = placed.flatMap(({ section, start, length }) => {
    const once = barsOf(section.chords) * BAR
    return Array.from({ length: length / once }, (_, i) => chordsOf(section.chords).map(({ tick, name }) => ({ tick: start + i * once + tick, name }))).flat()
  }).filter(({ name }, i, all) => name !== all[i - 1]?.name)
  const fade = [{ param: "gain_db" as const, on: true, points: [{ tick: at - fadeBars * BAR, value: master_db }, { tick: at, value: -40 }] }]
  return {
    title, ppq: 480, bpm, time_signature: "4/4", tempo_map: [{ tick: 0, bpm }], signature_map: [{ tick: 0, num: 4, den: 4 }], key, chords, patterns, tracks,
    sections: placed.map(({ section: { kind }, start, length }, i) => ({ id: `s${i + 1}`, name: "", kind, tick_start: start, tick_end: start + length, lyrics_section: null })),
    master: { gain_db: master_db, loudness_lufs: -14, ...(fadeBars > 0 && { automation: fade }) }, lyrics: { ref: null }, score: { ref: null },
  }
}
