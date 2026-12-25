// Legt die geschriebenen Takte aller Stimmen in gespielter Reihenfolge auf die Zeitachse des Songs. Reine Funktionen bis auf den Bericht.
import type { Note } from "../types"
import { MusicXmlError } from "./errors"
import { LAST_TICK, type At, type ReadBar } from "./partRead"
import { playOrder, type RepeatMarks } from "./repeats"
import { change, omit, type MusicXmlReport } from "./report"

const PPQ = 480
export const MAX_NOTES = 100_000
const MAX_POINTS = 20_000

export interface Played {
  /** Geschriebener Takt, ab 0 */
  bar: number
  start: number
}
export interface Timeline {
  played: Played[]
  end: number
  signatures: { tick: number; num: number; den: number }[]
}

function mergeMarks(all: readonly RepeatMarks[]): RepeatMarks {
  return { forward: all.some((m) => m.forward), times: Math.max(0, ...all.map((m) => m.times)), ending: all.find((m) => m.ending)?.ending ?? null, endingStop: all.some((m) => m.endingStop) }
}

/** Ein Takt ist so lang wie sein Inhalt, ein leerer so lang, wie die Taktart sagt. Steht der nächste dann neben dem Raster, beginnt dort die Taktart neu. */
export function layBars(parts: readonly ReadBar[][], report: MusicXmlReport): Timeline {
  const count = Math.max(0, ...parts.map((p) => p.length))
  let time = { num: 4, den: 4 }
  const written = Array.from({ length: count }, (_, i) => {
    const bars = parts.flatMap((p) => p[i] ?? [])
    time = bars.find((b) => b.time)?.time ?? time
    const nominal = (time.num * PPQ * 4) / time.den, filled = Math.round(Math.max(...bars.map((b) => b.length)))
    if (filled > 0 && filled !== nominal && i > 0 && i < count - 1 && !bars.some((b) => b.implicit)) change(report, "uneven_bars")
    return { ...time, nominal, length: filled > 0 ? filled : nominal, marks: mergeMarks(bars.map((b) => b.repeat)) }
  })
  const { order, unclear } = playOrder(written.map((b) => b.marks)), played: Played[] = [], signatures: Timeline["signatures"] = []
  if (unclear > 0) omit(report, "repeats")
  let tick = 0
  for (const bar of order) {
    const { num, den, nominal, length } = written[bar], last = signatures.at(-1)
    if (!last || last.num !== num || last.den !== den || (tick - last.tick) % nominal !== 0) signatures.push({ tick, num, den })
    played.push({ bar, start: tick })
    tick += length
    if (tick > LAST_TICK) throw new MusicXmlError("too_long")
  }
  report.bars = played.length
  return { played, end: tick, signatures }
}

/** Noten einer Stimme. Übergebundene werden zu einer. `room`: So viele passen noch in den Song. */
export function layNotes(bars: readonly ReadBar[], played: readonly Played[], room: number, report: MusicXmlReport): Note[] {
  const out: Note[] = [], ties = new Map<number, Note>(), there = new Map<string, Note>()
  const sorted = bars.map((b) => [...b.notes].sort((a, c) => a.at - c.at))
  for (const { bar, start } of played) {
    for (const { at, length, pitch, velocity, tieIn, tieOut } of sorted[bar] ?? []) {
      const from = start + Math.round(at), to = Math.max(from + 1, start + Math.round(at + length)), held = ties.get(pitch), same = there.get(`${from}/${pitch}`)
      if (Math.abs(at - Math.round(at)) > 1e-6 || Math.abs(at + length - Math.round(at + length)) > 1e-6) change(report, "rounded")
      let note: Note
      if (tieIn && held && Math.abs(held[0] + held[1] - from) <= 1) {
        note = held
        note[1] = to - note[0]
        ties.delete(pitch)
      } else if (same) {
        change(report, "unisons")
        note = same
        note[1] = Math.max(note[1], to - from)
      } else {
        note = [from, to - from, pitch, velocity]
        out.push(note)
        there.set(`${from}/${pitch}`, note)
        if (out.length > room) throw new MusicXmlError("too_many_notes", { count: MAX_NOTES - room + out.length, limit: MAX_NOTES })
      }
      if (tieOut) {
        if (ties.has(pitch) && ties.get(pitch) !== note) change(report, "open_ties")
        ties.set(pitch, note)
      }
    }
  }
  for (let i = ties.size; i > 0; i--) change(report, "open_ties")
  return out.sort((a, b) => a[0] - b[0] || a[2] - b[2])
}

/** Angaben aller Stimmen an ihrer Songstelle, aufsteigend. Je Stelle gilt die erste, Wiederholtes fällt weg. */
export function layPoints<T>(parts: readonly ReadBar[][], played: readonly Played[], end: number, pick: (bar: ReadBar) => At<T>[], repeat = false): { tick: number; value: T }[] {
  const found = new Map<number, T>()
  for (const { bar, start } of played) {
    for (const part of parts) {
      for (const { at, value } of part[bar] ? pick(part[bar]) : []) {
        const tick = start + Math.round(at)
        if (tick < end && !found.has(tick)) found.set(tick, value)
      }
    }
    if (found.size > MAX_POINTS) throw new MusicXmlError("too_many_points", { limit: MAX_POINTS })
  }
  const all = [...found].map(([tick, value]) => ({ tick, value })).sort((a, b) => a.tick - b.tick)
  return repeat ? all : all.filter((p, i) => i === 0 || p.value !== all[i - 1].value)
}
