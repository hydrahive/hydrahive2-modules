// Song → MIDI-Datei Typ 1 mit 480 Ticks je Viertel (SPEC-STUDIO.md §6.1). Reine Funktion, Gegenstück zu toSong.ts.
// Gerechnet wird in Ticks: Über Sekunden würden Noten durch Rundung verrutschen.
import { eventsFrom } from "../core/chase"
import type { FlatEvent } from "../core/flatten"
import { Budget, placeTrack, type PlacedNote } from "../core/place"
import { tempoClock, type TempoClock } from "../core/time"
import type { MidiEvent, MidiTrack, SongDraft } from "../types"
import { textType, tonalityBytes } from "./meta"
import { oneLine } from "./text"
import { metaEvent, textEvent, writeMidi, type FileEvent } from "./write"

const DRUM_CHANNEL = 9
const [NOTE_OFF, NOTE_ON, CC, PROGRAM, PRESSURE, BEND] = [0x80, 0x90, 0xb0, 0xc0, 0xd0, 0xe0]

export interface MidiExportOptions {
  /** Nur diese Spuren, sonst alle MIDI-Spuren */
  trackIds?: string[]
  /** Ausschnitt in Ticks. Die Datei beginnt bei `from` und endet bei `to`. */
  from?: number
  to?: number
}

interface Range {
  from: number
  /** Ohne Angabe unendlich */
  to: number
}

/** Audiospuren, Spur-Lautstärke und Panorama stehen nicht in der Datei. Wirft `too_many_events` wie die Wiedergabe. */
export function songToMidi(song: SongDraft, opts: MidiExportOptions = {}): ArrayBuffer {
  const from = Math.max(0, Math.round(opts.from ?? 0))
  const range: Range = { from, to: opts.to === undefined ? Infinity : Math.max(from, Math.round(opts.to)) }
  const tracks = song.tracks.filter((t): t is MidiTrack =>
    t.kind === "midi" && (!opts.trackIds || opts.trackIds.includes(t.id)))
  const clock = tempoClock(song.tempo_map)
  const budget = new Budget()
  const slots = assignPorts(tracks)
  const multiPort = slots.some((s) => s.port > 0)

  const content = [conductor(song, range), ...tracks.map((track, i) => {
    const { port, channel } = slots[i]
    const head = [textEvent(0, 3, oneLine(track.name)), ...(multiPort ? [metaEvent(0, 0x21, [port])] : [])]
    return [...head, ...voice(song, track, channel, range, clock, budget)]
  })]
  const blocks = tracks.flatMap((t) => t.parts.map((p) => p.tick_start + p.length - from))
  const end = range.to === Infinity
    ? [...content.map((events) => events[events.length - 1].tick), ...blocks].reduce((a, b) => Math.max(a, b), 0)
    : range.to - from
  return writeMidi(song.ppq, content, end)
}

/** Jede Spur bekommt einen eigenen Kanal, Schlagzeug immer Kanal 10. Sind alle belegt, geht es am nächsten Port weiter. */
function assignPorts(tracks: MidiTrack[]): { port: number; channel: number }[] {
  let drums = 0
  let melodies = 0
  return tracks.map((t) => {
    if (t.instrument.drums) return { port: drums++, channel: DRUM_CHANNEL }
    const nr = melodies++
    return { port: Math.floor(nr / 15), channel: nr % 15 < DRUM_CHANNEL ? nr % 15 : (nr % 15) + 1 }
  })
}

/** Erste Spur der Datei: alles, was für das ganze Stück gilt. Der Urheberhinweis steht laut Norm ganz vorn. */
function conductor(song: SongDraft, { from, to }: Range): FileEvent[] {
  const out: FileEvent[] = []
  if (song.score.copyright) out.push(textEvent(0, 2, song.score.copyright))
  out.push(textEvent(0, 3, oneLine(song.title) || "MIDI"))
  for (const { tick, bpm } of inRange(song.tempo_map, from, to)) {
    // Mehr als drei Byte passen nicht: Langsamer als 3,58 BPM geht in MIDI nicht.
    const us = Math.min(0xffffff, Math.round(60_000_000 / bpm))
    out.push(metaEvent(tick, 0x51, [us >> 16, (us >> 8) & 255, us & 255]))
  }
  for (const { tick, num, den } of inRange(song.signature_map, from, to)) {
    out.push(metaEvent(tick, 0x58, [num, Math.log2(den), Math.max(1, Math.round(96 / den)), 8]))
  }
  const tonality = song.key ? tonalityBytes(song.key) : null
  if (tonality) out.push(metaEvent(0, 0x59, tonality))
  for (const s of song.sections) {
    if (s.tick_end > from && s.tick_start < to) out.push(textEvent(Math.max(0, s.tick_start - from), 6, oneLine(s.name) || s.kind))
  }
  for (const [tick, kind, text] of song.score.texts ?? []) {
    if (tick >= from && tick < to) out.push(textEvent(tick - from, textType(kind), text))
  }
  return out.sort((a, b) => a.tick - b.tick)
}

/** Punkte einer Tempo- oder Taktkarte im Ausschnitt. Was an seinem Anfang gilt, steht bei Tick 0. */
function inRange<T extends { tick: number }>(map: T[], from: number, to: number): T[] {
  return map
    .filter((p, i) => p.tick < to && (map[i + 1]?.tick ?? Infinity) > from)
    .map((p) => ({ ...p, tick: Math.max(0, p.tick - from) }))
}

function voice(
  song: SongDraft, track: MidiTrack, channel: number, { from, to }: Range, clock: TempoClock, budget: Budget,
): FileEvent[] {
  const shift = track.delay_ms / 1000
  const at = (tick: number) => (shift ? Math.max(0, Math.round(clock.toTicks(clock.toSeconds(tick) + shift))) : tick)
  const placed = placeTrack(song.patterns, track, budget)

  const events = placed.events.map(({ tick, event }): FlatEvent => ({ time: at(tick), type: "event", event }))
  events.sort((a, b) => a.time - b.time)
  const notes = placed.notes.flatMap((n) => {
    const start = at(n.start)
    const end = at(n.end)
    // Bei negativem Versatz: ganz vor dem Songanfang. Im Ausschnitt: vorher begonnene Noten fehlen wie bei der Wiedergabe.
    if (end <= 0 || start < from || start >= to) return []
    return [{ ...n, start: start - from, end: Math.min(Math.max(end, start + 1), to) - from }]
  })

  const { bank, program } = track.instrument
  const message = (tick: number, status: number, ...data: number[]): FileEvent => ({ tick, bytes: [status | channel, ...data] })
  const offs = notes.map((n) => message(n.end, NOTE_OFF, n.pitch, 64))
  const controls = [
    message(0, CC, 0, bank & 127), message(0, CC, 32, (bank >> 7) & 127), message(0, PROGRAM, program),
    ...eventsFrom({ trackId: track.id, events }, from).flatMap((e) =>
      e.type === "event" && e.time < to ? [message(e.time - from, ...eventBytes(e.event))] : []),
  ]
  const ons = byStart(notes).map((n) => message(n.start, NOTE_ON, n.pitch, n.velocity))
  // Die Sortierung ist stabil, zur selben Zeit gilt also: Noten-Ende, Regler, Noten-Anfang.
  return [...offs, ...controls, ...ons].sort((a, b) => a.tick - b.tick)
}

function eventBytes(e: MidiEvent): [status: number, ...data: number[]] {
  switch (e[1]) {
    case "cc":
      return [CC, e[2], e[3]]
    case "bend":
      return [BEND, e[2] & 127, e[2] >> 7]
    case "program":
      return [PROGRAM, e[2]]
    case "pressure":
      return [PRESSURE, e[2]]
  }
}

/**
 * Nach Anfang geordnet. Ein Noten-Ende nennt in MIDI nur die Tonhöhe und gilt beim Einlesen der ältesten offenen Note.
 * Beginnen zwei gleiche Tonhöhen zusammen, steht deshalb die kürzere vorn. Liegt eine Note ganz in einer früher
 * begonnenen derselben Tonhöhe, tauschen beide beim Einlesen ihr Ende: Das lässt sich in MIDI nicht ausdrücken.
 */
function byStart(notes: PlacedNote[]): PlacedNote[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start)
  const places = new Map<number, number[]>()
  sorted.forEach((n, i) => {
    const list = places.get(n.pitch)
    if (list) list.push(i)
    else places.set(n.pitch, [i])
  })
  for (const list of places.values()) {
    const same = list.map((i) => sorted[i]).sort((a, b) => a.start - b.start || a.end - b.end)
    list.forEach((place, k) => { sorted[place] = same[k] })
  }
  return sorted
}
