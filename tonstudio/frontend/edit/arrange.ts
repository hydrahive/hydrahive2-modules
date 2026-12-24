// Baut die Zeitachse aus Stücken der alten neu zusammen: Grundlage für Verschieben, Verdoppeln und Löschen von
// Abschnitten (sections.ts). Alles, was eine Zeit hat, wandert mit. Am Anfang jedes Stücks gelten Tempo, Takt und Akkord,
// die dort schon galten, und derselbe Stand der Regler (seamState.ts) und derselbe Wert jeder Automations-Kurve
// (automationMove.ts).
import { cutTempo, PPQ, tempoClock, type TempoClock } from "../core/time"
import type { Clip, Part, ScoreText, Section, SignaturePoint, Song, TempoPoint } from "../types"
import { lastStoredTick, moveAutomation } from "./automationMove"
import { EditError } from "./errors"
import { MAX_TICK, patternsOf, withinLimits, withinLooseLimit } from "./limits"
import { endOf, freshIds, isMidi, wrap } from "./parts"
import { restoreState, STATE, stateParts } from "./seamState"

/** Ausschnitt der alten Zeitachse, `to` gehört nicht mehr dazu. Das letzte Stück reicht bis `Infinity`. */
export interface Piece {
  from: number
  to: number
}
/** `at`: neue Stelle des Stücks */
interface Placed extends Piece {
  at: number
}

/** Steht im Akkord-Verlauf, wo kein Akkord gilt, obwohl davor einer steht. */
export const NO_CHORD = "N.C."

/**
 * Sekunden: Näher beieinander ist dieselbe Stelle. Der Unterschied kommt vom Rechnen mit Kommazahlen und vom letzten Tick
 * einer geschnittenen Tempo-Rampe, der ein festes Tempo hat (`cutTempo`).
 */
const SAME_TIME = 1e-4
/** BPM: Näher beieinander ist dasselbe Tempo, wenn geschnittene Rampen wieder zusammenwachsen. */
const SAME_BPM = 1e-6

export function rearrange(song: Song, pieces: Piece[]): Song {
  const placed = place(pieces)
  if (placed.length === 1 && placed[0].from === 0) return song
  const grown = placed[placed.length - 1].at - placed[placed.length - 1].from
  if (grown > 0 && lastTick(song) + grown > MAX_TICK) throw new EditError("ticks", MAX_TICK)

  const tempo_map = keep(song.tempo_map, moveTempo(song.tempo_map, placed))
  const signature_map = keep(song.signature_map, moveSignatures(song.signature_map, placed))
  const texts = song.score.texts && keep(song.score.texts, moveTexts(song.score.texts, placed))
  const { tracks, patterns } = moveTracks(song, placed, tempoClock(tempo_map))
  const next = withinLimits(moveAutomation({
    ...song, patterns, tempo_map, signature_map,
    bpm: tempo_map[0].bpm,
    time_signature: `${signature_map[0].num}/${signature_map[0].den}`,
    chords: keep(song.chords, moveChords(song.chords, placed)),
    sections: keep(song.sections, moveSections(song.sections, placed)),
    tracks: keep(song.tracks, tracks),
    score: texts === song.score.texts ? song.score : { ...song.score, texts },
  }, placed))
  return (texts?.length ?? 0) > (song.score.texts?.length ?? 0) ? withinLooseLimit(next) : next
}

/** Leere Stücke fallen weg. Was schon vorher aneinander lag, bleibt ein Stück und wird nicht zerschnitten. */
function place(pieces: Piece[]): Placed[] {
  const out: Placed[] = []
  for (const { from, to } of pieces) {
    if (to <= from) continue
    const last = out.at(-1)
    if (last?.to === from) last.to = to
    else out.push({ from, to, at: last ? last.at + last.to - last.from : 0 })
  }
  return out
}

function lastTick(song: Song): number {
  let last = lastStoredTick(song)
  const see = (tick: number) => { last = Math.max(last, tick) }
  for (const t of song.tracks) if (isMidi(t)) for (const p of t.parts) see(endOf(p))
  for (const s of song.sections) see(s.tick_end)
  for (const list of [song.chords, song.tempo_map, song.signature_map]) for (const p of list) see(p.tick)
  for (const [tick] of song.score.texts ?? []) see(tick)
  return last
}

/** Das alte Feld, wenn sich darin nichts geändert hat */
const keep = <T>(old: T[], next: T[]): T[] => (old.length === next.length && next.every((v, i) => v === old[i]) ? old : next)
const at = <T extends { tick: number }>(point: T, tick: number): T => (point.tick === tick ? point : { ...point, tick })

/** Was am Anfang des Stücks gilt, und die Punkte darin */
function inPiece<T extends { tick: number }>(list: readonly T[], { from, to }: Piece): { start: T | undefined; inside: T[] } {
  return { start: list.findLast((p) => p.tick <= from), inside: list.filter((p) => p.tick > from && p.tick < to) }
}

function movePoints<T extends { tick: number }>(list: readonly T[], placed: Placed[], same: (a: T, b: T) => boolean): T[] {
  const out: T[] = []
  for (const piece of placed) {
    const { start, inside } = inPiece(list, piece)
    const running = out.at(-1)
    if (start && !(running && same(running, start))) out.push(at(start, piece.at))
    for (const p of inside) out.push(at(p, p.tick - piece.from + piece.at))
  }
  return out
}

/** Ein Schnitt mitten in einer Rampe teilt sie. Liegen beide Teile wieder aneinander, wird sie eins. */
function moveTempo(map: readonly TempoPoint[], placed: Placed[]): TempoPoint[] {
  const out: TempoPoint[] = []
  for (const { from, to, at: place } of placed) {
    const [start, ...inside] = cutTempo(map, from, to).map((p) => at(p, p.tick - from + place))
    const running = out.at(-1)
    if (!running) out.push(start)
    else {
      if (onLine(out.at(-2), running, start)) out.pop()          // Endtempo des Schnitts, die Rampe geht hier weiter
      const last = out[out.length - 1]
      const same = !last.ramp && !start.ramp && last.bpm === start.bpm
      if (!same && !(start.ramp && onLine(last, start, inside[0]))) out.push(start)
    }
    out.push(...inside)
  }
  return out
}

/** Liegt `point` auf einer Rampe, die von `before` geradewegs zu `after` läuft? */
function onLine(before: TempoPoint | undefined, point: TempoPoint, after: TempoPoint | undefined): boolean {
  if (!before?.ramp || !after) return false
  const share = (point.tick - before.tick) / (after.tick - before.tick)
  return Math.abs(before.bpm + (after.bpm - before.bpm) * share - point.bpm) <= SAME_BPM
}

function moveChords(chords: Song["chords"], placed: Placed[]): Song["chords"] {
  const sorted = [...chords].sort((a, b) => a.tick - b.tick)
  // Ein Stück ohne Akkord erbt nicht den des Stücks davor. Ganz vorn im Song braucht es dafür keinen Eintrag.
  const none = { tick: -1, name: NO_CHORD }
  const moved = movePoints(sorted[0]?.tick === 0 ? sorted : [none, ...sorted], placed, (a, b) => a.name === b.name)
  return moved[0]?.name === NO_CHORD && !chords.includes(moved[0]) ? moved.slice(1) : moved
}

/**
 * Ein Taktwechsel beginnt immer einen neuen Takt. Fängt ein Stück mitten im Takt an, füllt sein Taktrest den Takt davor
 * auf, wenn er hineinpasst, sonst beginnt er einen eigenen. Der nächste Taktstrich bekommt einen Eintrag, damit er und
 * alle weiteren an ihren Noten bleiben. Einträge, die an einer Nahtstelle nichts mehr ändern, entfallen.
 */
function moveSignatures(map: readonly SignaturePoint[], placed: Placed[]): SignaturePoint[] {
  const out: SignaturePoint[] = []
  const same = (a: SignaturePoint, b: SignaturePoint) => a.num === b.num && a.den === b.den
  const barOf = (s: SignaturePoint) => (s.num * PPQ * 4) / s.den
  /** Ticks seit dem letzten Taktstrich */
  const phase = (s: SignaturePoint, tick: number) => (tick - s.tick) % barOf(s)
  const put = (point: SignaturePoint, tick: number) => {
    const running = out.at(-1)
    if (!running || !same(running, point) || phase(running, tick) !== 0) out.push(at(point, tick))
  }
  for (const piece of placed) {
    const { start, inside } = inPiece(map, piece)
    if (!start) continue
    const shift = piece.at - piece.from
    const nextBar = Math.min(piece.from + barOf(start) - phase(start, piece.from), inside[0]?.tick ?? Infinity)
    const running = out.at(-1)
    const begun = running && same(running, start) ? phase(running, piece.at) : 0
    const fits = begun > 0 && begun + Math.min(nextBar, piece.to) - piece.from <= barOf(start)
    if (!fits) put(start, piece.at)
    if (nextBar < piece.to && inside[0]?.tick !== nextBar) put(start, nextBar + shift)
    for (const p of inside) {
      if (p.tick === nextBar) put(p, p.tick + shift)
      else out.push(at(p, p.tick + shift))
    }
  }
  return out
}

/** Angaben zur Datei oder Spur („@…“ steht im Kopf von Karaoke-Dateien) gehören zu keiner Songstelle und bleiben. */
const FILE_TEXTS = new Set<ScoreText[1]>(["name", "instrument", "program", "device"])
const isFileText = ([, kind, text]: ScoreText) => FILE_TEXTS.has(kind) || (kind === "text" && text.startsWith("@"))

function moveTexts(texts: readonly ScoreText[], placed: Placed[]): ScoreText[] {
  const out = texts.flatMap((entry, index) => {
    if (isFileText(entry)) return [{ entry, index }]
    const [tick, kind, text] = entry
    return placed.filter((p) => tick >= p.from && tick < p.to).map((p) => {
      const next = tick - p.from + p.at
      return { index, entry: next === tick ? entry : [next, kind, text] as ScoreText }
    })
  })
  return out.sort((a, b) => a.entry[0] - b.entry[0] || a.index - b.index).map((o) => o.entry)
}

/**
 * Abschnitte, die ganz in einem Stück liegen, wandern mit ihm und werden mit ihm verdoppelt. Ragt einer über die
 * Schnittstelle (nur bei Abschnitten, die sich überlappen), behält er den längsten Teil, der zusammenhängt.
 */
function moveSections(sections: Section[], placed: Placed[]): Section[] {
  const newId = freshIds("s", sections.map((s) => s.id))
  const out = sections.flatMap((s) => {
    const whole = placed.filter((p) => p.from <= s.tick_start && s.tick_end <= p.to)
    if (whole.length > 0) {
      return whole.map((p, i) => {
        const tick_start = s.tick_start - p.from + p.at
        if (i === 0 && tick_start === s.tick_start) return s
        return { ...s, id: i === 0 ? s.id : newId(), tick_start, tick_end: tick_start + s.tick_end - s.tick_start }
      })
    }
    const runs: [number, number][] = []
    for (const p of placed) {
      const [from, to] = [Math.max(s.tick_start, p.from), Math.min(s.tick_end, p.to)]
      if (to <= from) continue
      const [start, end] = [from - p.from + p.at, to - p.from + p.at]
      const last = runs.at(-1)
      if (last?.[1] === start) last[1] = end
      else runs.push([start, end])
    }
    if (runs.length === 0) return []
    const [tick_start, tick_end] = runs.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a))
    return tick_start === s.tick_start && tick_end === s.tick_end ? [s] : [{ ...s, tick_start, tick_end }]
  })
  return out.sort((a, b) => a.tick_start - b.tick_start)
}

/**
 * Diese IDs tragen Blöcke und Clips, deren Anfang ein Schnitt des Songablaufs ist. Nur solche Schnitte wachsen wieder zu,
 * wenn beide Hälften erneut aneinander liegen: Sonst blieben Noten, die über die Grenze klingen, nach dem Zurückschieben
 * gekappt. Was der Nutzer selbst geteilt oder nebeneinander gelegt hat, bleibt getrennt.
 */
export const CUT = "cut"
export const isCut = (id: string) => /^cut\d+$/.test(id)

/** Wer den alten Anfang behält, behält beim ersten Mal auch die ID. */
function namer(copy: () => string, cut: () => string): (item: { id: string }, ownStart: boolean) => string {
  const used = new Set<object>()
  return (item, ownStart) => {
    if (!ownStart) return cut()
    if (used.has(item)) return isCut(item.id) ? cut() : copy()
    used.add(item)
    return item.id
  }
}

function moveTracks(song: Song, placed: Placed[], newClock: TempoClock): Pick<Song, "tracks" | "patterns"> {
  // Eindeutig über Blöcke und Clips zusammen: Beide lassen sich gemeinsam auswählen.
  const taken = song.tracks.flatMap((t) => (isMidi(t) ? t.parts : t.clips).map((x) => x.id))
  const cut = freshIds(CUT, taken)
  const partId = namer(freshIds("b", taken), cut)
  const clipId = namer(freshIds("c", taken), cut)
  const oldClock = tempoClock(song.tempo_map)
  // Innerhalb eines Stücks bleibt das Tempo gleich, in Sekunden verschiebt es sich also nur als Ganzes.
  const inSeconds = placed.map((p) => ({
    from: oldClock.toSeconds(p.from), to: p.to === Infinity ? Infinity : oldClock.toSeconds(p.to), at: newClock.toSeconds(p.at),
  }))
  const stateIds = { part: freshIds(STATE, taken), pattern: freshIds(STATE, Object.keys(song.patterns)) }
  const added: Song["patterns"] = {}
  const gone = new Set<string>()
  const tracks = song.tracks.map((t) => {
    if (isMidi(t)) {
      const old = stateParts(song.patterns, t.parts)
      const moved = moveParts(song, t.parts.slice(old.length), placed, partId)
      const seams = placed.flatMap((p) => [p.from, ...old.map((s) => s.tick_start).filter((tick) => tick > p.from && tick < p.to)]
        .map((from) => ({ from, at: from - p.from + p.at })))
      const state = restoreState(song, t, moved, seams, stateIds)
      Object.assign(added, state.patterns)
      for (const p of old) if (!state.parts.some((s) => s.pattern_id === p.pattern_id)) gone.add(p.pattern_id)
      const parts = keep(t.parts, [...state.parts, ...moved])
      return parts === t.parts ? t : { ...t, parts }
    }
    const clips = keep(t.clips, moveClips(t.clips, inSeconds, clipId))
    return clips === t.clips ? t : { ...t, clips }
  })
  return { tracks, patterns: replacePatterns(song.patterns, added, gone, tracks) }
}

/** Nimmt neue Stand-Patterns auf und wirft die der weggefallenen Stand-Blöcke hinaus, wenn sie niemand sonst benutzt. */
function replacePatterns(old: Song["patterns"], added: Song["patterns"], gone: Set<string>, tracks: Song["tracks"]): Song["patterns"] {
  if (gone.size === 0 && Object.keys(added).length === 0) return old
  for (const t of tracks) for (const id of patternsOf(t)) gone.delete(id)
  return { ...Object.fromEntries(Object.entries(old).filter(([id]) => !gone.has(id))), ...added }
}

type Namer = ReturnType<typeof namer>

function moveParts(song: Song, parts: Part[], placed: Placed[], newId: Namer): Part[] {
  const cycle = (p: Part) => song.patterns[p.pattern_id].length
  const cut = parts.flatMap((part) => placed.flatMap((piece) => {
    const from = Math.max(part.tick_start, piece.from)
    const to = Math.min(endOf(part), piece.to)
    if (to <= from) return []
    const tick_start = from - piece.from + piece.at
    const left = from - part.tick_start
    const id = newId(part, left === 0)
    if (id === part.id && tick_start === part.tick_start && to === endOf(part)) return [part]
    return [{ ...part, id, tick_start, length: to - from, offset: left === 0 ? part.offset : wrap(part.offset + left, cycle(part)) }]
  }))
  const seams = new Set(placed.map((p) => p.at))
  return heal(cut, (p) => p.tick_start, (p) => seams.has(p.tick_start),
    (a, b) => a.pattern_id === b.pattern_id && a.mute === b.mute && endOf(a) === b.tick_start
      && wrap(a.offset + a.length, cycle(a)) === wrap(b.offset, cycle(b)),
    (a, b) => ({ ...a, length: a.length + b.length }))
}

function moveClips(clips: Clip[], placed: Placed[], newId: Namer): Clip[] {
  const near = (a: number, b: number) => Math.abs(a - b) <= SAME_TIME
  const endAt = (c: Clip) => c.t_start + c.src_end - c.src_start
  const cut = clips.flatMap((clip) => placed.flatMap((piece) => {
    const from = Math.max(clip.t_start, piece.from)
    const to = Math.min(endAt(clip), piece.to)
    if (to - from <= SAME_TIME) return []
    const ownStart = near(from, clip.t_start)
    const ownEnd = near(to, endAt(clip))
    const id = newId(clip, ownStart)
    const t_start = Math.max(0, (ownStart ? clip.t_start : from) - piece.from + piece.at)
    if (id === clip.id && ownEnd && near(t_start, clip.t_start)) return [clip]
    return [{
      ...clip, id, t_start,
      src_start: ownStart ? clip.src_start : clip.src_start + from - clip.t_start,
      src_end: ownEnd ? clip.src_end : clip.src_start + to - clip.t_start,
      fade_in: ownStart ? clip.fade_in : 0,
      fade_out: ownEnd ? clip.fade_out : 0,
    }]
  }))
  return heal(cut, (c) => c.t_start, (c) => placed.some((p) => near(p.at, c.t_start)),
    (a, b) => a.source_rel === b.source_rel && a.gain_db === b.gain_db && a.fade_out === 0 && b.fade_in === 0
      && near(endAt(a), b.t_start) && near(a.src_end, b.src_start),
    (a, b) => ({ ...a, src_end: b.src_end, fade_out: b.fade_out }))
}

/** Lässt Schnitte zuwachsen, an denen die passende linke Hälfte wieder anliegt. Die Reihenfolge der Liste bleibt. */
function heal<T extends { id: string }>(
  items: T[], startOf: (item: T) => number, atSeam: (item: T) => boolean, fits: (left: T, right: T) => boolean, join: (left: T, right: T) => T,
): T[] {
  const rights = items.filter((item) => isCut(item.id) && atSeam(item)).sort((a, b) => startOf(a) - startOf(b))
  let out = items
  for (const right of rights) {
    const index = out.indexOf(right)
    // Hälften desselben Blocks stehen in der Liste beieinander, die nächste davor passt am besten.
    const before = out.findLastIndex((left, i) => i < index && fits(left, right))
    const found = before >= 0 ? before : out.findIndex((left) => left !== right && fits(left, right))
    if (found < 0) continue
    const joined = join(out[found], right)
    const next = rights.indexOf(out[found])
    if (next >= 0) rights[next] = joined
    out = out.flatMap((item, i) => (i === found ? [joined] : i === index ? [] : [item]))
  }
  return out
}
