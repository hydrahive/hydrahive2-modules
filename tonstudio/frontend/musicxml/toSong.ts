// MusicXML → Song im Format v2. Entweder ein ganzer Song oder ein Fehler mit Code. Texte aus der Datei sind Fremdtext.
import { GM_NAMES } from "../midi/gm"
import { noControls, oneLine } from "../midi/text"
import type { MidiTrack, Pattern, Section, SongDraft } from "../types"
import { MusicXmlError } from "./errors"
import { readPart } from "./partRead"
import { change, newReport, omit, type MusicXmlReport } from "./report"
import { readPartList, type PartInfo } from "./sounds"
import { checkWork, layBars, layNotes, layPoints, MAX_NOTES } from "./timeline"
import { child, childrenOf, textIn, type XmlNode } from "./xmlRead"

// Grenzen aus backend/song_model.py und song_model_midi.py
const MAX_TRACKS = 64, MAX_SECTIONS = 200
const MAX_TITLE = 200, MAX_NAME = 120, MAX_SECTION = 80, MAX_COPYRIGHT = 2_000

/** Eine Zeile ohne Steuerzeichen, höchstens so viele Zeichen, wie der Server zählt */
function clean(text: string, max: number, report: MusicXmlReport): string {
  const line = oneLine(noControls(text.replace(/\s+/g, " "))), chars = line.length > max ? [...line] : null
  if (!chars || chars.length <= max) return line
  change(report, "shortened")
  return chars.slice(0, max).join("").trim()
}

function onlyUnpitched(part: XmlNode): boolean {
  const notes = childrenOf(part, "measure").flatMap((m) => childrenOf(m, "note"))
  return notes.some((n) => child(n, "unpitched")) && !notes.some((n) => child(n, "pitch"))
}

export function musicXmlToSong(root: XmlNode, fileName: string): { song: SongDraft; report: MusicXmlReport } {
  const report = newReport(), list = readPartList(root), found = childrenOf(root, "part")
  if (found.length > MAX_TRACKS) throw new MusicXmlError("too_many_tracks", { count: found.length, limit: MAX_TRACKS })
  const infos = found.map((p): PartInfo => {
    const info = list.get(p.attributes.get("id") ?? "") ?? { id: "", name: "", drums: false, program: null, bank: 0, pitches: new Map(), extra: 0 }
    // Ohne MIDI-Angaben verraten es die Noten.
    return info.drums || !onlyUnpitched(p) ? info : { ...info, drums: true, bank: 0, extra: 0 }
  })
  const parts = found.map((p, i) => readPart(p, infos[i], report)), { played, end, signatures } = layBars(parts, report)
  checkWork(parts, played)

  const patterns: Record<string, Pattern> = {}
  const tracks = parts.map((bars, i): MidiTrack => {
    const { name: own, drums, program, bank, extra } = infos[i], notes = layNotes(bars, played, MAX_NOTES - report.notes, report)
    omit(report, "extra_programs", extra)
    report.notes += notes.length
    const name = clean(own, MAX_NAME, report) || (drums ? "Drums" : GM_NAMES[program ?? 0]), id = `p${i + 1}`
    // Eine Stimme nur aus Pausen bleibt als leere Spur.
    if (notes.length > 0) patterns[id] = { name, kind: drums ? "drums" : "notes", length: end, grid: { steps: 16, swing: 0 }, notes, events: [] }
    return {
      id: `t${i + 1}`, kind: "midi", name, role: drums ? "drums" : "other", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [],
      instrument: { soundfont: "builtin", bank, program: program ?? 0, drums, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0,
      parts: notes.length > 0 ? [{ id: `b${i + 1}`, pattern_id: id, tick_start: 0, length: end, offset: 0, mute: false }] : [],
    }
  })
  if (report.notes === 0) throw new MusicXmlError("no_notes")
  report.tracks = tracks.length

  const tempo = layPoints(parts, played, end, (b) => b.tempos).map(({ tick, value }) => ({ tick, bpm: value }))
  if (tempo[0]?.tick !== 0) tempo.unshift({ tick: 0, bpm: 120 })
  const keys = parts.map((bars) => bars.flatMap((b) => b.tonality ?? [])).find((names) => names.length > 0) ?? []
  omit(report, "key_changes", keys.filter((name, i) => i > 0 && name !== keys[i - 1]).length)
  report.copyright = clean(childrenOf(child(root, "identification"), "rights").map((r) => r.text).join(" · "), MAX_COPYRIGHT, report)
  const file = clean(fileName, MAX_TITLE, report), titles = [textIn(child(root, "work"), "work-title"), textIn(root, "movement-title"), file.replace(/\.[^.]*$/, ""), "MusicXML"]
  const song: SongDraft = {
    title: titles.map((x) => clean(x, MAX_TITLE, report)).find((x) => x !== "")!,
    ppq: 480, bpm: tempo[0].bpm, time_signature: `${signatures[0].num}/${signatures[0].den}`, tempo_map: tempo, signature_map: signatures, key: keys[0] ?? null,
    chords: layPoints(parts, played, end, (b) => b.chords).map(({ tick, value }) => ({ tick, name: value })),
    sections: sectionsOf(layPoints(parts, played, end, (b) => b.sections, true), end, report),
    patterns, tracks, master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null },
    score: { ref: null, format: "musicxml", file_name: file, copyright: report.copyright, texts: [] },
  }
  return { song, report }
}

/** Jede Proben-Marke beginnt einen Abschnitt bis zur nächsten. */
function sectionsOf(marks: readonly { tick: number; value: string }[], end: number, report: MusicXmlReport): Section[] {
  const named = marks.map(({ tick, value }) => ({ tick, name: clean(value, MAX_SECTION, report) })).filter((m) => m.name !== "")
  omit(report, "sections", named.length - MAX_SECTIONS)
  return named.slice(0, MAX_SECTIONS).map(({ tick, name }, i) => ({ id: `s${i + 1}`, name, kind: "other", tick_start: tick, tick_end: named[i + 1]?.tick ?? end, lyrics_section: null }))
}
