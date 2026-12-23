// MIDI-Datei → Song im Format v2 (SPEC-STUDIO.md §4, §6.1). Reine Funktion: entweder ein ganzer Song oder ein Fehler.
import type { MidiEvent, MidiTrack, Note, Pattern, Section, SignaturePoint, SongDraft } from "../types"
import { MidiImportError } from "./errors"
import { GM_NAMES } from "./gm"
import { collectMeta, type Meta } from "./meta"
import type { MidiFile } from "./read"
import { change, newReport, omit, type ImportReport } from "./report"
import { oneLine, shorten } from "./text"
import { collectVoices, splitInstrument, type RawNote, type Voice, type Voices } from "./voices"

const PPQ = 480
// Grenzen aus backend/song_model.py und song_model_midi.py
const MAX_TRACKS = 64
const MAX_NOTES = 100_000
const MAX_EVENTS = 200_000
const MAX_SECTIONS = 200
const LAST_TICK = 999_000_000          // etwas unter MAX_TICK, damit der letzte Takt noch voll wird
const DRUM_CHANNEL = 9

export function midiToSong(file: MidiFile): { song: SongDraft; report: ImportReport } {
  const report = newReport()
  const toTick = (t: number) => Math.round((t * PPQ) / file.division)
  if (file.tracks.some((t) => toTick(t.at(-1)?.ticks ?? 0) > LAST_TICK)) throw new MidiImportError("too_long")

  const found = collectVoices(file, report)
  const meta = collectMeta(file, toTick, new Set(found.voices.map((v) => v.fileTrack)), report)
  checkLimits(found, meta)

  const used = new Set(found.voices.map((v) => v.channel))
  for (const [channel, list] of found.controls) if (!used.has(channel)) omit(report, "silent_channel", list.length)
  const controls = new Map([...found.controls].map(([channel, list]) =>
    [channel, list.map((e) => [toTick(e[0]), ...e.slice(1)] as MidiEvent)]))

  const perFileTrack = new Map<number, number>()
  for (const v of found.voices) perFileTrack.set(v.fileTrack, (perFileTrack.get(v.fileTrack) ?? 0) + 1)

  const patterns: Record<string, Pattern> = {}
  const tracks = found.voices.map((voice, i): MidiTrack => {
    const notes = voice.notes.map((n) => toNote(n, file.division, toTick, report))
    const { program, bank, events } = splitInstrument(controls.get(voice.channel) ?? [], notes[0][0])
    const drums = voice.channel % 16 === DRUM_CHANNEL
    const shared = (perFileTrack.get(voice.fileTrack) ?? 0) > 1
    const name = shorten(trackName(file, meta, voice, notes[0][0], drums ? "Drums" : GM_NAMES[program], shared), 120, report)
    const end = Math.max(notes.reduce((m, n) => Math.max(m, n[0] + n[1]), 0), (events.at(-1)?.[0] ?? -1) + 1)
    const length = nextBar(meta.signature, end)
    patterns[`p${i + 1}`] = { name, kind: drums ? "drums" : "notes", length, grid: { steps: 16, swing: 0 }, notes, events }
    return {
      id: `t${i + 1}`, kind: "midi", name, role: drums ? "drums" : "other", color: null,
      gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [],
      instrument: { soundfont: "builtin", bank, program, drums, drum_map: "gm" },
      transpose: 0, velocity_offset: 0, delay_ms: 0,
      parts: [{ id: `b${i + 1}`, pattern_id: `p${i + 1}`, tick_start: 0, length, offset: 0, mute: false }],
    }
  })

  report.tracks = tracks.length
  report.notes = found.voices.reduce((n, v) => n + v.notes.length, 0)
  report.copyright = meta.copyright
  const songEnd = Math.max(...Object.values(patterns).map((p) => p.length))
  const song: SongDraft = {
    title: title(file, meta, found.voices, report),
    ppq: PPQ,
    bpm: meta.tempo[0].bpm,
    time_signature: `${meta.signature[0].num}/${meta.signature[0].den}`,
    tempo_map: meta.tempo,
    signature_map: meta.signature,
    key: meta.tonality,
    chords: [],
    sections: toSections(meta, songEnd, report),
    patterns,
    tracks,
    master: { gain_db: 0, loudness_lufs: -14 },
    lyrics: { ref: null },
    score: {
      ref: null, format: "midi", file_name: shorten(oneLine(file.fileName), 200, report),
      copyright: meta.copyright, texts: meta.texts,
    },
  }
  return { song, report }
}

function checkLimits({ voices, controls }: Voices, meta: Meta): void {
  const notes = voices.reduce((n, v) => n + v.notes.length, 0)
  if (notes === 0) throw new MidiImportError("no_notes")
  if (voices.length > MAX_TRACKS) throw new MidiImportError("too_many_tracks", { count: voices.length, limit: MAX_TRACKS })
  if (notes > MAX_NOTES) throw new MidiImportError("too_many_notes", { count: notes, limit: MAX_NOTES })
  // Regler eines Kanals gehen an jede seiner Stimmen und zählen dort jeweils mit
  const events = voices.reduce((n, v) => n + (controls.get(v.channel)?.length ?? 0), 0)
  const count = Math.max(events, meta.tempo.length, meta.signature.length)
  if (count > MAX_EVENTS) throw new MidiImportError("too_many_events", { count, limit: MAX_EVENTS })
}

function toNote(n: RawNote, division: number, toTick: (t: number) => number, report: ImportReport): Note {
  const start = toTick(n.start)
  if ((n.start * PPQ) % division || (n.end * PPQ) % division) change(report, "rounded")
  return [start, Math.max(1, toTick(n.end) - start), n.pitch, n.velocity]
}

function trackName(file: MidiFile, meta: Meta, voice: Voice, firstNote: number, sound: string, shared: boolean): string {
  if (file.format === 0) return sound                    // der Spurname ist dort der Titel des Stücks
  const { name, text } = meta.perTrack[voice.fileTrack]
  const own = name || (text && text.tick <= firstNote ? text.value : "")
  if (!own) return sound
  return shared ? `${own} – ${sound}` : own
}

/** Der Name der ersten Spur ist der Titel, außer sie ist selbst eine Stimme. */
function title(file: MidiFile, meta: Meta, voices: Voice[], report: ImportReport): string {
  const isVoice = file.format === 1 && voices.some((v) => v.fileTrack === 0)
  const stem = oneLine(file.fileName.replace(/\.[^.]*$/, ""))
  return shorten(meta.karaokeTitle || (isVoice ? "" : meta.perTrack[0].name) || stem || "MIDI", 200, report)
}

/** Nächster Taktstrich ab `tick` (mindestens 1). Ein Taktwechsel beginnt immer einen neuen Takt. */
export function nextBar(map: SignaturePoint[], tick: number): number {
  let i = 0
  while (i + 1 < map.length && map[i + 1].tick < tick) i++
  const bar = (map[i].num * PPQ * 4) / map[i].den
  const end = map[i].tick + Math.ceil((tick - map[i].tick) / bar) * bar
  return Math.min(end, map[i + 1]?.tick ?? Infinity)
}

/** Jede Marke wird ein Abschnitt bis zur nächsten. Marken am selben Tick werden zusammengefasst. */
function toSections(meta: Meta, songEnd: number, report: ImportReport): Section[] {
  const merged: { tick: number; name: string }[] = []
  for (const m of meta.markers) {
    const last = merged.at(-1)
    if (last?.tick === m.tick) last.name = `${last.name} / ${m.name}`
    else merged.push({ ...m })
  }
  omit(report, "markers", merged.length - MAX_SECTIONS)
  return merged.slice(0, MAX_SECTIONS).map((m, i) => ({
    id: `s${i + 1}`, name: shorten(m.name, 80, report), kind: "other", tick_start: m.tick,
    tick_end: merged[i + 1]?.tick ?? Math.max(songEnd, nextBar(meta.signature, m.tick + 1)), lyrics_section: null,
  }))
}
