// Mitschnitt vom Launchpad → Blöcke im Song. Reine Funktionen für `useStudio.change`, Regeln wie in slots.ts. Die Blöcke
// zeigen auf das Pattern ihres Platzes, sind also Geister-Kopien. Mitgeschnitten wird in studio/launchCapture.ts.
import type { MidiTrack, Part, SlotName, Song } from "../types"
import { touchedBars } from "./captureGuard"
import { EditError } from "./errors"
import { MAX_TICK, patternUsers, withinLimits } from "./limits"
import { freshIds, isMidi, partIds, wrap } from "./parts"
import { restoreState, STATE, stateParts, type Seam } from "./seamState"
import { layBlocks } from "./slots"

/** Was auf einer Spur von `from` bis `to` spielte: ein Platz, „stop“: nichts, `null`: der Song */
export interface CaptureSpan {
  from: number
  to: number
  slot: SlotName | "stop" | null
  /** Hier lag Schritt 1 des Patterns. Weicht nur dann von `from` ab, wenn der Anfang nicht (mehr) dazugehört. */
  origin: number
}
/** Spur-ID → Stücke, aufsteigend und ohne Überlappung */
export type Capture = ReadonlyMap<string, readonly CaptureSpan[]>

/** Hängt ein Stück an. Setzt es das vorige nahtlos fort, bleibt es eines. */
export function addSpan(spans: CaptureSpan[], span: CaptureSpan): void {
  const last = spans[spans.length - 1]
  if (last && last.to === span.from && last.slot === span.slot && last.origin === span.origin) spans[spans.length - 1] = { ...last, to: span.to }
  else if (span.to > span.from) spans.push(span)
}

const cut = (spans: readonly CaptureSpan[], from: number, to: number): CaptureSpan[] =>
  spans.map((s) => ({ ...s, from: Math.max(s.from, from), to: Math.min(s.to, to) })).filter((s) => s.to > s.from)

/** Ein späterer Durchlauf ersetzt im Bereich, was vorher dort gespielt wurde. */
export function overwrite(before: readonly CaptureSpan[], later: readonly CaptureSpan[], from: number, to: number): readonly CaptureSpan[] {
  if (to <= from) return before
  const out: CaptureSpan[] = []
  for (const span of [...cut(before, -Infinity, from), ...cut(later, from, to), ...cut(before, to, Infinity)]) addSpan(out, span)
  return out
}

export const hasPads = (capture: Capture): boolean => [...capture.values()].some((spans) => spans.some((s) => s.slot !== null && s.slot !== "stop"))

/**
 * Legt den Mitschnitt in den Song. Wo ein Platz oder nichts spielte, weichen die Blöcke der Spur, angeschnittene behalten
 * ihren Teil außerhalb. Wo der Song weiterlief, ändert sich nichts, ebenso auf Audiospuren und eingefrorenen und wo ein
 * Platz spielte, den es nicht mehr gibt. `began`: der Song zu Beginn des Mitschnitts. Takte, die sich seitdem auf einer Spur
 * geändert haben, bleiben: Frisch Eingespieltes geht nicht verloren. Ohne gespielten Platz kommt derselbe Song zurück.
 */
export function captureToSong(song: Song, capture: Capture, began: Song = song): Song {
  const lanes = song.tracks.filter(isMidi).filter((t) => !t.frozen).map((track) => {
    const spans = touchedBars(began, song, track.id).reduce<readonly CaptureSpan[]>(
      (all, { from, to }) => overwrite(all, [{ from, to, slot: null, origin: 0 }], from, to), capture.get(track.id) ?? [])
    return { track, all: runs(song, track.slots ?? {}, spans) }
  })
  if (!lanes.some(({ all }) => all.some((run) => run.links.length > 0))) return song
  let next = song
  for (const { track, all } of lanes) {
    const before = next
    for (const { from, to, links } of all) {
      if (to > MAX_TICK) throw new EditError("ticks", MAX_TICK)
      next = layBlocks(next, trackIn(next, track.id), links, from, to)
    }
    if (next !== before) next = keepControls(next, track, all)
  }
  return next === song ? song : withinLimits(next)
}

const trackIn = (song: Song, id: string): MidiTrack => song.tracks.filter(isMidi).find((t) => t.id === id)!

/**
 * Lautstärke, Klang und andere Regler wie beim Spielen, auch wenn sie in einem Block standen, der gewichen ist: Jeder Platz
 * beginnt mit dem Stand des Songs, und dahinter gilt wieder, was dort vorher galt. Gerechnet wird wie beim Songablauf.
 */
function keepControls(song: Song, before: MidiTrack, all: readonly Run[]): Song {
  const track = trackIn(song, before.id)
  const old = stateParts(song.patterns, before.parts)
  const moved = track.parts.slice(old.length)
  const seams: Seam[] = [
    ...old.map((p) => p.tick_start).filter((tick) => !all.some((run) => tick >= run.from && tick < run.to)).map((tick) => ({ from: tick, at: tick })),
    ...all.flatMap(({ to, links }): Seam[] => [...links.map(({ tick_start: tick }): Seam => ({ from: tick, at: tick, fresh: true })), { from: to, at: to }]),
  ]
  const state = restoreState(song, before, moved, seams, { part: freshIds(STATE, partIds(song)), pattern: freshIds(STATE, Object.keys(song.patterns)) })
  const same = state.parts.length === old.length && state.parts.every((p, i) => p === old[i])
  if (same) return song
  const next = { ...song, tracks: song.tracks.map((t) => (t === track ? { ...track, parts: [...state.parts, ...moved] } : t)) }
  const gone = new Set(old.map((p) => p.pattern_id).filter((id) => !patternUsers(next).has(id)))
  return { ...next, patterns: { ...Object.fromEntries(Object.entries(song.patterns).filter(([id]) => !gone.has(id))), ...state.patterns } }
}

interface Run {
  from: number
  to: number
  links: Omit<Part, "id">[]
}

/** Zusammenhängende Bereiche, in denen die Spur nicht den Song spielte */
function runs(song: Song, slots: Partial<Record<SlotName, string>>, spans: readonly CaptureSpan[]): Run[] {
  const out: Run[] = []
  for (const { slot, origin, ...span } of spans) {
    const [from, to] = [Math.max(0, Math.round(span.from)), Math.round(span.to)]
    const pattern_id = slot === null || slot === "stop" ? undefined : slots[slot]
    if ((pattern_id === undefined && slot !== "stop") || to <= from) continue
    const last = out[out.length - 1]
    const run = last?.to === from ? last : { from, to, links: [] }
    if (run !== last) out.push(run)
    run.to = to
    if (pattern_id === undefined) continue
    run.links.push({ pattern_id, tick_start: from, length: to - from, offset: wrap(from - Math.round(origin), song.patterns[pattern_id].length), mute: false })
  }
  return out
}
