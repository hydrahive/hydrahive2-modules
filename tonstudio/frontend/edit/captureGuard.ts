// Was sich während eines Mitschnitts im Song geändert hat, etwa durch eine Aufnahme oder von Hand, darf er am Ende nicht
// überschreiben. Hier stehen die Takte, in denen eine Spur anders ist als zu Beginn. Reine Funktionen.
import { barAt } from "../core/bars"
import { Budget, eachRepeat } from "../core/place"
import type { MidiTrack, Song } from "../types"
import { endOf, isMidi } from "./parts"
import { isStatePart } from "./seamState"

export interface Bars {
  from: number
  to: number
}

/** Noten und Regler, wie sie im Song stehen: Inhalt samt Stelle → Bereich */
function contentOf(patterns: Song["patterns"], track: MidiTrack): Map<string, Bars> {
  const out = new Map<string, Bars>()
  const budget = new Budget()
  for (const part of track.parts) {
    const pattern = patterns[part.pattern_id]
    if (!pattern || part.mute || isStatePart(patterns, part)) continue
    eachRepeat(part, pattern, budget, (base, lo, hi) => {
      const add = (tick: number, length: number, rest: readonly unknown[]) => {
        if (tick < lo || tick >= hi) return
        const from = base + tick
        let name = `${from} ${JSON.stringify(rest)}`
        while (out.has(name)) name += "+"          // dieselbe Note noch einmal
        out.set(name, { from, to: Math.max(from + 1, Math.min(from + length, endOf(part))) })
      }
      for (const [tick, ...rest] of pattern.notes) add(tick, rest[0], rest)
      for (const [tick, ...rest] of pattern.events) add(tick, 1, rest)
    })
  }
  return out
}

/**
 * Ganze Takte, in denen die Spur neue, geänderte oder gelöschte Noten hat, aufsteigend und ohne Überlappung. Wer beim Spielen
 * das Pattern eines Pads ändert, ändert damit nicht den Song: Der Pad bringt es ja selbst mit.
 */
export function touchedBars(before: Song, after: Song, trackId: string): Bars[] {
  const find = (song: Song) => song.tracks.filter(isMidi).find((t) => t.id === trackId)
  const [old, now] = [find(before), find(after)]
  if (!old || !now) return []
  if (old.parts === now.parts && now.parts.every((p) => before.patterns[p.pattern_id] === after.patterns[p.pattern_id])) return []
  const onPads = Object.values(now.slots ?? {}).filter((id) => before.patterns[id] && after.patterns[id]).map((id) => [id, after.patterns[id]])
  const was = contentOf({ ...before.patterns, ...Object.fromEntries(onPads) }, old)
  const is = contentOf(after.patterns, now)
  const changed = [...[...was].filter(([name]) => !is.has(name)), ...[...is].filter(([name]) => !was.has(name))].map(([, range]) => range)
  const out: Bars[] = []
  for (const { from, to } of changed.sort((a, b) => a.from - b.from)) {
    const bars = { from: barAt(after.signature_map, from).start, to: barAt(after.signature_map, to - 1).next }
    const last = out[out.length - 1]
    if (last && bars.from <= last.to) last.to = Math.max(last.to, bars.to)
    else out.push(bars)
  }
  return out
}
