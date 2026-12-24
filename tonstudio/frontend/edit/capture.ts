// Mitschnitt vom Launchpad → Blöcke im Song. Reine Funktionen für `useStudio.change`, Regeln wie in slots.ts. Die Blöcke
// zeigen auf das Pattern ihres Platzes, sind also Geister-Kopien. Mitgeschnitten wird in studio/launchCapture.ts.
import type { Part, SlotName, Song } from "../types"
import { EditError } from "./errors"
import { MAX_TICK, withinLimits } from "./limits"
import { isMidi, wrap } from "./parts"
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
 * ihren Teil außerhalb. Wo der Song weiterlief, ändert sich nichts, ebenso auf Audiospuren und eingefrorenen. Ein Platz,
 * den es nicht mehr gibt, ist still. Ohne gespielten Platz kommt derselbe Song zurück.
 */
export function captureToSong(song: Song, capture: Capture): Song {
  if (!hasPads(capture)) return song
  let next = song
  for (const track of song.tracks) {
    if (!isMidi(track) || track.frozen) continue
    for (const { from, to, links } of runs(song, track.slots ?? {}, capture.get(track.id) ?? [])) {
      if (to > MAX_TICK) throw new EditError("ticks", MAX_TICK)
      const now = next.tracks.filter(isMidi).find((t) => t.id === track.id)!
      next = layBlocks(next, now, links, from, to)
    }
  }
  return next === song ? song : withinLimits(next)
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
    if (slot === null || to <= from) continue
    const last = out[out.length - 1]
    const run = last?.to === from ? last : { from, to, links: [] }
    if (run !== last) out.push(run)
    run.to = to
    const pattern_id = slot === "stop" ? undefined : slots[slot]
    if (pattern_id === undefined) continue
    run.links.push({ pattern_id, tick_start: from, length: to - from, offset: wrap(from - Math.round(origin), song.patterns[pattern_id].length), mute: false })
  }
  return out
}
