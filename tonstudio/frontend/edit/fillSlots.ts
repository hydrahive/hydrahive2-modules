// „Aus dem Song füllen“: Jeder Abschnitt wird eine Zeile des Launchpads, ohne Abschnitte je acht Takte. Reine Funktionen
// für `useStudio.change`, Regeln wie in slots.ts. Ein Platz läuft in Schleife, sein Pattern ist deshalb genau so lang wie der
// Bereich. Welche Noten zu einem Bereich gehören, entscheidet wie beim Teilen eines Blocks die geschriebene Stelle. Was
// vorher angefangen hat, fehlt, was über das Ende hinaus klingt, hört dort auf.
import { barAt, barStart } from "../core/bars"
import { CC_RESET, firstAt, stateAt } from "../core/chase"
import type { FlatEvent } from "../core/flatten"
import { Budget, eachRepeat, silentRows, strokes, swung, unswung } from "../core/place"
import { EngineError } from "../engine/errors"
import type { GridRow, MidiEvent, MidiTrack, Note, NoteExtra, Part, Pattern, SlotName, Song } from "../types"
import { EditError } from "./errors"
import { LIMITS, SLOTS, withinLimits } from "./limits"
import { clamp, endOf, freshPatternIds, isMidi, wrap } from "./parts"
import { controlsOf, eventsOf, isStatePart, type Moment, transition } from "./seamState"
import { assignSlot } from "./slots"

const BARS = 8
const MAX_STEPS = 256

export interface SlotFill {
  /** Derselbe Song, wenn es nichts zu tun gab */
  song: Song
  /** Zeilen, in denen mindestens ein Platz neu belegt ist */
  rows: number
  /** Es gab mehr verschiedene Abschnitte als Plätze, die letzten fehlen. */
  dropped: boolean
}

interface Range {
  from: number
  to: number
  name: string
}
/** Note eines Bereichs, Stellen ab dessen Anfang */
interface Heard {
  source: Pattern
  note: Note
  /** geschrieben, mit Swing, und mit Swing und Verschiebung */
  written: number
  even: number
  start: number
  /** So lange darf sie klingen, bis ihr Block oder der Bereich endet. */
  room: number
  /** in einer stummen Zeile */
  silent: boolean
}

export const fillSlots = (song: Song): Song => fillFromSong(song).song

/** Wie `fillSlots`, dazu die Angaben für die Oberfläche */
export function fillFromSong(song: Song): SlotFill {
  try {
    return fill(song)
  } catch (e) {
    // Mehr, als sich überhaupt abspielen lässt: Ausgeschrieben passt es erst recht nicht in den Song.
    throw e instanceof EngineError && e.code === "too_many_events" ? new EditError("notes", LIMITS.notes) : e
  }
}

function fill(song: Song): SlotFill {
  const tracks = song.tracks.filter(isMidi).filter((t) => !t.frozen)
  const { rows, dropped } = distinctRows(song, tracks)
  const events = new Map(tracks.map((t) => [t, eventsOf(song.patterns, t, t.parts)]))
  const newId = freshPatternIds(song)
  const added: Record<string, Pattern> = {}
  const puts: [track: string, slot: SlotName, pattern: string][] = []
  rows.forEach(({ range, heard }, i) => tracks.forEach((track, lane) => {
    if (track.slots?.[SLOTS[i]] !== undefined || !heard[lane].some((h) => sounds(track, h))) return
    const control = controlIn(song, track, range, events.get(track)!)
    let id = wholePattern(song, track, range, control)
    if (id === undefined) added[id = newId()] = writePattern(track, range, heard[lane], control)
    puts.push([track.id, SLOTS[i], id])
  }))
  if (puts.length === 0) return { song, rows: 0, dropped }
  const base = Object.keys(added).length > 0 ? { ...song, patterns: { ...song.patterns, ...added } } : song
  const next = puts.reduce((s, [track, slot, id]) => assignSlot(s, track, slot, id), base)
  return { song: withinLimits(next), rows: new Set(puts.map(([, slot]) => slot)).size, dropped }
}

/** Blöcke, die klingen können */
const openParts = (song: Song, track: MidiTrack) => track.parts.filter((p) => !p.mute && !isStatePart(song.patterns, p))
const sounds = (track: MidiTrack, { note: [, , pitch, , extra], silent }: Heard): boolean =>
  !silent && (extra?.p ?? 1) > 0 && (track.pads?.[pitch] !== undefined || (pitch + track.transpose >= 0 && pitch + track.transpose <= 127))

/** Bereiche mit verschiedenen Noten, höchstens so viele wie Plätze. Wo auf keiner Spur etwas klingt, entsteht keine Zeile. */
function distinctRows(song: Song, tracks: MidiTrack[]): { rows: { range: Range; heard: Heard[][] }[]; dropped: boolean } {
  const budget = new Budget()
  const seen = new Set<string>()
  const rows: { range: Range; heard: Heard[][] }[] = []
  for (const range of ranges(song, tracks)) {
    const heard = tracks.map((t) => notesIn(song, t, range, budget))
    const tones = heard.map((list, lane) => list.filter((h) => sounds(tracks[lane], h))
      .map(({ start, room, note: [, length, pitch, velocity, x] }) => [start, Math.min(length, room), pitch, velocity, x?.p ?? 1, x?.r ?? 1].join()).sort())
    const key = JSON.stringify([range.to - range.from, tones])
    if (tones.every((t) => t.length === 0) || seen.has(key)) continue
    if (rows.length === SLOTS.length) return { rows, dropped: true }
    seen.add(key)
    rows.push({ range, heard })
  }
  return { rows, dropped: false }
}

function* ranges(song: Song, tracks: MidiTrack[]): Generator<Range> {
  const sections = song.sections.filter((s) => s.tick_end > s.tick_start).sort((a, b) => a.tick_start - b.tick_start)
  if (sections.length > 0) return yield* sections.map((s) => ({ from: s.tick_start, to: s.tick_end, name: s.name }))
  const last = tracks.flatMap((t) => openParts(song, t)).reduce((end, p) => Math.max(end, endOf(p)), 0)
  if (last === 0) return
  // Das letzte Stück endet mit dem Takt, in dem der Song endet: Sonst liefe eine kurze Schleife mit langer Stille.
  const end = barAt(song.signature_map, last - 1).next
  for (let bar = 1, from = 0; from < end; bar += BARS) {
    const to = Math.min(end, barStart(song.signature_map, bar + BARS))
    yield { from, to, name: "" }
    from = to
  }
}

function notesIn(song: Song, track: MidiTrack, { from, to }: Range, budget: Budget): Heard[] {
  const out: Heard[] = []
  const parts = openParts(song, track).filter((p) => p.tick_start < to && endOf(p) > from).sort((a, b) => a.tick_start - b.tick_start)
  for (const part of parts) {
    const source = song.patterns[part.pattern_id]
    const silent = silentRows(source)
    const begin = Math.max(from, part.tick_start)
    const end = Math.min(to, endOf(part))
    const cut: Part = { ...part, tick_start: begin, length: end - begin, offset: wrap(part.offset + begin - part.tick_start, source.length) }
    eachRepeat(cut, source, budget, (base, lo, hi) => {
      for (const note of source.notes) {
        const [tick, , pitch, , extra] = note
        if (tick < lo || tick >= hi) continue
        const even = base + swung(source, tick, pitch) - from
        // Am Rand eines Blocks hält die Wiedergabe eine Note auf. Am Rand des Bereichs macht sie das auf dem Platz selbst.
        const start = clamp(even + (extra?.s ?? 0), begin > from ? begin - from : -Infinity, end < to ? end - from - 1 : Infinity)
        const room = start >= to - from ? Infinity : end - from - Math.max(0, start)
        out.push({ source, note, written: base + tick - from, even, start, room, silent: silent(pitch) })
      }
    })
  }
  return out
}

/** Pattern, das genau den Bereich füllt. Bräuchte es dafür noch Regler am Anfang, klänge es auf dem Platz anders. */
function wholePattern(song: Song, track: MidiTrack, { from, to }: Range, control: Control): string | undefined {
  const [part, other] = openParts(song, track).filter((p) => p.tick_start < to && endOf(p) > from)
  const { length, events } = song.patterns[part.pattern_id]
  const fits = !other && part.tick_start === from && endOf(part) === to && length === to - from && part.offset % length === 0
  return fits && control.complete && control.inside.length === events.length ? part.pattern_id : undefined
}

/** Regler eines Bereichs: `start` stellt den Stand vom Anfang her, `inside` sind die eigenen. */
interface Control {
  start: MidiEvent[]
  inside: FlatEvent[]
  /** Die eigenen genügen: nach dem Umschalten, das Pedal und Tonhöhenrad selbst löst, und im nächsten Durchlauf. */
  complete: boolean
}

/**
 * Vor einem Platz kann jeder andere geklungen haben, auch er selbst bis zu seinem Ende. `start` nennt deshalb jeden Regler,
 * den die Spur irgendwo benutzt, auch wenn er in Grundstellung steht. Was der Bereich gleich selbst einstellt, bleibt weg.
 */
function controlIn(song: Song, track: MidiTrack, { from, to }: Range, events: FlatEvent[]): Control {
  // Stand-Blöcke stehen vor allen anderen Reglern derselben Stelle und gehören zum Stand davor.
  const state = track.parts.filter((p) => p.tick_start === from && !p.mute && isStatePart(song.patterns, p))
    .reduce((n, p) => n + song.patterns[p.pattern_id].events.length, 0)
  const at = firstAt(events, from) + state
  const inside = events.slice(at, firstAt(events, to))
  const own = inside.filter((e) => e.time === from)
  const moment = (before: FlatEvent[]): Moment => {
    const stand = (all: FlatEvent[]) => controlsOf(track, stateAt(all, Infinity))
    return { before: stand(before), after: stand([...before, ...own]) }
  }
  const before = events.slice(0, at)
  const want = moment(before)
  const [any, reset] = [unknown(events), { time: 0, type: "event", event: [0, "cc", CC_RESET, 0] } satisfies FlatEvent]
  const complete = [[...any, reset], [...before, ...inside]].every((state) => transition(moment(state), want).length === 0)
  return { start: transition(moment(any), want), inside, complete }
}

/** Alle Regler der Spur auf einem Wert, den es nicht gibt. Programme zuerst, sie setzen Einstellungen von Trommeln zurück. */
function unknown(events: FlatEvent[]): FlatEvent[] {
  const all = events.flatMap((e) => (e.type === "event" ? [e.event] : []))
  const sound = (e: MidiEvent) => e[1] === "program" || (e[1] === "cc" && (e[2] === 0 || e[2] === 32))
  const selects = (e: MidiEvent) => e[1] === "cc" && e[2] >= 98 && e[2] <= 101
  const lost = (e: MidiEvent): MidiEvent => (e[1] === "cc" ? [0, "cc", e[2], -1] : [0, e[1], -1])
  return [
    ...all.filter(sound).map(lost), ...all.filter((e) => !sound(e) && !(e[1] === "cc" && e[2] === CC_RESET)).map((e) => (selects(e) ? e : lost(e))),
    ...all.filter(selects).map(lost),
  ].map((event): FlatEvent => ({ time: 0, type: "event", event }))
}

function writePattern(track: MidiTrack, { from, to, name }: Range, heard: Heard[], { start, inside }: Control): Pattern {
  const first = heard[0].source
  const length = to - from
  const { grid, straight, kept } = gridFor(heard, length)
  const pattern: Pattern = { name: name || first.name || track.name, kind: first.kind, length, grid, notes: [], events: [] }
  pattern.notes = kept.flatMap((h) => writeNote(pattern, h, straight)).sort((a, b) => a[0] - b[0])
  pattern.events = [...start, ...inside.flatMap(({ time, ...e }) => (
    "event" in e ? [[time - from, ...e.event.slice(1)] as unknown as MidiEvent] : []))]
  return pattern
}

/**
 * Ein Raster für alle Blöcke. Klingt damit jede Note, wo sie klingen soll, bleiben Swing und geschriebene Stellen. Sonst
 * (`straight`) stehen die Noten dort, wo man sie hört. Sind Zeilen nicht überall gleich geschaltet, bleibt nur stumm, was
 * überall stumm ist, und Noten, die nur in einem der Blöcke stumm waren, fehlen.
 */
function gridFor(heard: Heard[], length: number): { grid: Pattern["grid"]; straight: boolean; kept: Heard[] } {
  const { grid: old, length: cycle } = heard[0].source
  let steps = Math.max(1, Math.round((old.steps * length) / cycle))
  while (steps > MAX_STEPS) steps = Math.ceil(steps / 2)
  const wanted = { ...heard[0].source, length, grid: { ...old, steps } }
  const straight = heard.some((h) => swung(wanted, h.written, h.note[2]) !== h.even)
  const switches = ({ grid: { rows = {} } }: Pattern) => JSON.stringify(Object.keys(rows).map((k) => [k, !!rows[k].mute, !!rows[k].solo]).filter(([, m, s]) => m || s))
  const same = new Set([...new Set(heard.map((h) => h.source))].map(switches)).size === 1
  const loud = new Set(heard.filter((h) => !h.silent).map((h) => h.note[2]))
  const kept = same ? heard : heard.filter((h) => !h.silent || !loud.has(h.note[2]))
  const rows: Record<string, GridRow> = {}
  for (const name of new Set([...Object.keys(old.rows ?? {}), ...(same ? [] : kept.map((h) => `${h.note[2]}`))])) {
    const { swing, ...rest } = old.rows?.[name] ?? {}
    const muted = kept.some((h) => h.silent && `${h.note[2]}` === name)
    const row: GridRow = { ...(same ? rest : muted ? { mute: true } : {}), ...(straight || swing === undefined ? {} : { swing }) }
    if (Object.keys(row).length > 0) rows[name] = row
  }
  return { grid: { steps, swing: straight ? 0 : old.swing, ...(Object.keys(rows).length > 0 ? { rows } : {}) }, straight, kept }
}

function writeNote(pattern: Pattern, { note, written, even, start, room }: Heard, straight: boolean): Note[] {
  const [, duration, pitch, velocity, extra] = note
  const put = (tick: number, at: number, length: number, { s: _, ...rest }: NoteExtra = {}): Note => {
    const s = at - swung(pattern, tick, pitch)
    const more: NoteExtra = s === 0 ? rest : { ...rest, s }
    return Object.keys(more).length > 0 ? [tick, length, pitch, velocity, more] : [tick, length, pitch, velocity]
  }
  const inside = (tick: number) => clamp(tick, 0, pattern.length - 1)
  const tick = straight ? inside(even) : written
  const count = strokes(note)
  if (duration <= room || count === 1) return [put(tick, start, Math.min(duration, room), extra)]

  // Angeschnittener Wirbel: Die Schläge behalten ihren Abstand. Geht das nicht in einer Note, wird jeder eine eigene.
  // Gewürfelte bleiben zusammen, sonst fiele jeder Schlag für sich.
  const { r: _, ...rest } = extra!
  const onset = (k: number) => Math.round((k * duration) / count)
  const left = Array.from({ length: count }, (_, k) => k).filter((k) => onset(k) < room)
  const n = left.length
  const whole = Math.min(onset(n), room)
  const exact = left.every((k) => Math.round((k * whole) / n) === onset(k))
  if (exact || (extra?.p ?? 1) < 1) return [put(tick, start, exact ? whole : onset(n), n > 1 ? { ...rest, r: n } : rest)]
  return left.map((k) => put(k === 0 ? tick : inside(unswung(pattern, start + onset(k), pitch)), start + onset(k), Math.min(onset(k + 1), room) - onset(k), rest))
}
