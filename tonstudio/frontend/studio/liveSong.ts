// Live-Umschalten, Teil Noten: Song und Zeitplan → Song für den Transport. Der echte Song bleibt, wie er ist. Eine Spur im
// Live-Betrieb bekommt einen einzigen Block mit ausgeschriebenen Noten, alles andere sind dieselben Objekte.
import { barAt } from "../core/bars"
import { CC_RESET, ORDERED, RESET_BY_121, stateAt } from "../core/chase"
import { placeTrack, Budget, type PlacedNote, type PlacedTrack } from "../core/place"
import { DEFAULTS } from "../edit/seamState"
import type { Loop } from "../engine/timeline"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Song } from "../types"
import { songEnd } from "./facts"
import { liveAudio } from "./liveAudio"
import { afterJump, isPlace, type LivePlan, type LiveSegment } from "./livePlan"

/** So viele Takte spielt ein Platz ohne Loop mindestens, auch auf einer Spur ohne Blöcke */
export const LIVE_BARS = 64

/** Zuletzt gerechneter Stand je Spur. Gleiche Eingaben liefern dieselben Objekte, sonst schriebe der Motor alles neu aus. */
export type LiveCache = Map<string, { inputs: unknown[]; parts: Part[]; pattern: Pattern }>

const block = (id: string, pattern_id: string, from: number, to: number): Part => ({ id, pattern_id, tick_start: from, length: to - from, offset: 0, mute: false })
const retick = (tick: number, event: MidiEvent): MidiEvent => [tick, ...event.slice(1)] as unknown as MidiEvent

export interface LiveView {
  /** Nur diesen Ausschnitt ausschreiben, siehe `windowAt`. `null`: alles bis zum Songende oder `LIVE_BARS` */
  window: Loop | null
  /** Audiospuren ohne Plätze und eingefrorene, die gerade schweigen: Dort lassen sich keine Noten weglassen. */
  muted: ReadonlySet<string>
}
/** Loops spielt nur das Launchpad, und dann gibt es einen Ausschnitt. */
const NO_LOOPS: Loop = { from: 0, to: 0 }
const WHOLE: LiveView = { window: null, muted: new Set() }

export function liveSong(song: Song, plans: ReadonlyMap<string, LivePlan>, loop: Loop | null, cache: LiveCache = new Map(), { window, muted }: LiveView = WHOLE): Song {
  for (const id of cache.keys()) if (!plans.has(id)) cache.delete(id)
  if (plans.size === 0) return song
  const patterns = { ...song.patterns }
  const tracks = song.tracks.map((track) => {
    const plan = plans.get(track.id)
    if (!plan) return track
    if (track.kind === "audio" && track.slots) return liveAudio(track, plan, loop, window ?? NO_LOOPS)
    if (track.kind !== "midi" || track.frozen) return muted.has(track.id) && !track.mute ? { ...track, mute: true } : track
    const end = window?.to ?? Math.max(songEnd(song), loop?.to ?? 0, barsAfter(song, plan.segments[plan.segments.length - 1].from))
    const used = [...track.parts.map((p) => p.pattern_id), ...Object.values(track.slots ?? {})].map((id) => song.patterns[id])
    const inputs = [plan, loop?.from, window?.from, end, track.parts, track.transpose, track.velocity_offset, JSON.stringify(track.slots), Object.keys(track.pads ?? {}).join(), ...used]
    let entry = cache.get(track.id)
    if (!entry || entry.inputs.length !== inputs.length || entry.inputs.some((v, i) => v !== inputs[i])) {
      const id = `live:${track.id}`
      entry = { inputs, parts: [block(id, id, 0, end)], pattern: write(song, track, plan, loop, end, window?.from ?? 0, window !== null) }
      cache.set(track.id, entry)
    }
    patterns[entry.parts[0].pattern_id] = entry.pattern
    return { ...track, parts: entry.parts }
  })
  return { ...song, patterns, tracks }
}

function barsAfter(song: Song, from: number): number {
  let tick = from
  for (let i = 0; i < LIVE_BARS; i++) tick = barAt(song.signature_map, tick).next
  return tick
}

function write(song: Song, track: MidiTrack, plan: LivePlan, loop: Loop | null, end: number, start: number, windowed: boolean): Pattern {
  const own = placeTrack(song.patterns, track, new Budget())
  own.events.sort((a, b) => a.tick - b.tick)
  let out = lay(song, track, own, plan.segments, end, start, windowed)
  const { cut } = plan
  if (cut !== undefined && loop) {
    const after = lay(song, track, own, [{ from: loop.from, slot: afterJump(plan) }], cut, start)
    // Was über die Schnittstelle hinweg klingt, beginnt einen Tick davor: So bricht der Tausch es nicht ab.
    // Ein Sample klingt von selbst weiter, seine Note braucht es dafür nicht.
    const rest = out.notes.filter((n) => n.end > cut && (n.start >= cut || !track.pads?.[n.written])).map((n) => (n.start < cut ? { ...n, start: cut - 1 } : n))
    const state = out.events.length + after.events.length > 0 ? standAt(out, cut, true).map((event) => ({ tick: cut - 1, event })) : []
    out = { notes: [...after.notes, ...rest], events: [...after.events, ...state, ...out.events.filter((e) => e.tick >= cut)] }
  }
  // Transponieren und Anschlag-Versatz rechnet der Motor noch einmal dazu, darum hier wieder heraus.
  const notes = out.notes.filter((n) => n.end > n.start)
    .map(({ start, end: to, written, velocity }): Note => [start, to - start, written, velocity - track.velocity_offset])
  return { name: "", kind: "notes", length: end, grid: { steps: 16, swing: 0 }, notes, events: out.events.map(({ tick, event }) => retick(tick, event)) }
}

const NOTHING: PlacedTrack = { notes: [], events: [] }

/** Schreibt die Segmente ab `start` aus. Vor dem ersten klingt nichts, jedes endet hart am Anfang des nächsten. */
function lay(song: Song, track: MidiTrack, own: PlacedTrack, segments: readonly LiveSegment[], end: number, start: number, windowed = false): PlacedTrack {
  const patternOf = (segment?: LiveSegment) => (isPlace(segment?.slot) ? song.patterns[track.slots?.[segment.slot] ?? ""] : undefined)
  const stateful = own.events.length > 0 || segments.some((s) => (patternOf(s)?.events.length ?? 0) > 0)
  const out: PlacedTrack = { notes: [], events: [] }
  segments.forEach((segment, i) => {
    const { from, slot } = segment
    const to = Math.min(end, segments[i + 1]?.from ?? end)
    const first = Math.max(from, start)
    if (to <= first) return
    const placed = slot === null ? own : placeSlot(song, track, segment, patternOf(segment), to, start)
    // Lautstärke, Panorama und Instrument der Spur gelten weiter, Pedal und Tonhöhenrad der alten Noten nicht.
    // Ein Ausschnitt beginnt immer so, auch am Songanfang: Sonst sähe der Stand beim Weiterschreiben anders aus.
    if (stateful && (i > 0 || first > 0 || windowed)) {
      const begin = [...leftovers(patternOf(segments[i - 1])), ...standAt(own, from, slot === null)]
      const now = first === from ? begin : slot === null ? standAt(own, first, true)
        : standAt({ notes: [], events: [...begin.map((event) => ({ tick: from, event })), ...placed.events].sort((a, b) => a.tick - b.tick) }, first, true)
      out.events.push(...now.map((event) => ({ tick: first, event })))
    }
    out.events.push(...placed.events.filter((e) => e.tick >= first && e.tick < to))
    // Was in den Ausschnitt hineinklingt, gehört dazu, sonst bräche es beim Weiterschreiben ab.
    out.notes.push(...placed.notes.filter((n) => n.start >= from && n.start < to && (n.end > first || first === from)).map((n): PlacedNote => (n.end > to ? { ...n, end: to } : n)))
  })
  return out
}

/** Pattern eines Platzes ab seiner Umschaltstelle. Durchläufe, die lange vor `start` zu Ende waren, fallen weg. */
function placeSlot(song: Song, track: MidiTrack, { from, slot }: LiveSegment, pattern: Pattern | undefined, to: number, start: number): PlacedTrack {
  const id = isPlace(slot) ? track.slots?.[slot] : undefined
  if (!pattern || id === undefined) return NOTHING
  const longest = Math.min(4 * pattern.length, pattern.notes.reduce((most, n) => Math.max(most, n[1]), 0))
  const skipped = Math.max(0, Math.floor((start - from - longest) / pattern.length) - 1)
  return placeTrack(song.patterns, { ...track, parts: [block(`live-${slot}`, id, from + skipped * pattern.length, to)] }, new Budget(), false, skipped)
}

/** Regler, die der vorige Platz verstellt haben kann, zurück in die Grundstellung */
function leftovers(pattern: Pattern | undefined): MidiEvent[] {
  const used = new Set(pattern?.events.flatMap((e) => (e[1] === "cc" && e[2] < 120 && !ORDERED.has(e[2]) && !RESET_BY_121.includes(`cc${e[2]}`) ? [e[2]] : [])))
  return [...used].map((cc) => [0, "cc", cc, DEFAULTS.get(`cc${cc}`) ?? 0])
}

/** Grundstellung und Reglerstand vor einer Stelle. `held`: samt Pedal, Tonhöhenrad und was sonst nur zu Noten gehört */
function standAt({ events }: PlacedTrack, tick: number, held: boolean): MidiEvent[] {
  const state = stateAt(events.map((e) => ({ time: e.tick, type: "event", event: e.event })), tick)
  const name = (e: MidiEvent) => (e[1] === "cc" ? `cc${e[2]}` : e[1])
  return [[0, "cc", CC_RESET, 0], ...state.filter((e) => name(e) !== `cc${CC_RESET}` && (held || !RESET_BY_121.includes(name(e))))]
}
