/** Anordnung der Termine im Zeitraster (Woche/Tag): Position in Minuten und Spalten bei Überschneidung. */
import { minutesOfDay } from "./dates"
import type { FamilyEvent } from "./types"

export interface Placed {
  event: FamilyEvent
  top: number       // Minuten ab 00:00
  height: number    // Minuten, mindestens MIN_MINUTES
  col: number
  cols: number
}

export const MIN_MINUTES = 30

/** Beginn und Ende des Termins innerhalb des Tages `day` (in Minuten, auf den Tag geschnitten). `end === start` = belegt den Tag nicht. */
export function clipToDay(e: FamilyEvent, day: string): { start: number; end: number } {
  const startsToday = e.start_local!.slice(0, 10) === day
  const endsToday = e.end_local!.slice(0, 10) === day
  const start = startsToday ? minutesOfDay(e.start_local!) : 0
  const end = endsToday ? minutesOfDay(e.end_local!) : 24 * 60
  // Endet der Termin genau um 00:00 dieses Tages, belegt er den Tag nicht mehr (wie `eventDays`): kein Mindestblock.
  if (!startsToday && endsToday && end === 0) return { start: 0, end: 0 }
  return { start, end: Math.max(end, start + MIN_MINUTES > 24 * 60 ? 24 * 60 : start + MIN_MINUTES) }
}

/** Termine mit Uhrzeit eines Tages nebeneinander legen, wo sie sich überschneiden. */
export function placeEvents(events: FamilyEvent[], day: string): Placed[] {
  const items = events.filter((e) => !e.all_day).map((event) => ({ event, ...clipToDay(event, day) })).filter((it) => it.end > it.start)
    .sort((a, b) => a.start - b.start || b.end - a.end)
  const placed: Placed[] = []
  let group: Placed[] = []
  let groupEnd = -1
  const closeGroup = () => {
    const cols = group.reduce((m, p) => Math.max(m, p.col + 1), 1)
    group.forEach((p) => { p.cols = cols })
    placed.push(...group)
    group = []
  }
  for (const it of items) {
    if (group.length > 0 && it.start >= groupEnd) closeGroup()
    const used = new Set(group.filter((p) => p.top + p.height > it.start).map((p) => p.col))
    let col = 0
    while (used.has(col)) col += 1
    group.push({ event: it.event, top: it.start, height: it.end - it.start, col, cols: 1 })
    groupEnd = Math.max(groupEnd, it.end)
  }
  if (group.length > 0) closeGroup()
  return placed
}

/** Jetzt-Linie: Minuten seit Mitternacht. */
export function nowMinutes(now: Date): number {
  return now.getHours() * 60 + now.getMinutes()
}
