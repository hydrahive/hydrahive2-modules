/** Datumsrechnung für den Kalender. Alles in lokaler Wandzeit des Browsers, Tage als `JJJJ-MM-TT`. */
import type { FamilyEvent } from "./types"

const pad = (n: number) => String(n).padStart(2, "0")

export function iso(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseDay(text: string): Date {
  const [y, m, d] = text.slice(0, 10).split("-").map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

export function addMonths(d: Date, n: number): Date {
  const first = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), last))
}

/** Montag der Woche von `d` (Wochenbeginn Montag). */
export function weekStart(d: Date): Date {
  return addDays(d, -((d.getDay() + 6) % 7))
}

/**
 * „Jetzt“ als Wandzeit der Familie: ein Date, dessen lokale Felder (Jahr … Minute) die Uhrzeit in `timeZone` zeigen.
 * So passen „heute“ und die Jetzt-Linie zu den Terminen (`start_local`), auch wenn der Browser anders eingestellt ist.
 */
export function familyNow(timeZone: string | undefined, now: Date = new Date()): Date {
  if (!timeZone) return now
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(now)
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
    return new Date(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"))
  } catch {
    return now
  }
}

/** Hat in der Familien-Zeitzone ein neuer Tag begonnen, seit `todayKey` bestimmt wurde? (Reine Funktion für den Minutentakt der Seite.) */
export function dayChanged(todayKey: string, timeZone: string | undefined, now: Date = new Date()): boolean {
  return iso(familyNow(timeZone, now)) !== todayKey
}

export function sameDay(a: Date, b: Date): boolean {
  return iso(a) === iso(b)
}

function isWeekend(d: Date): boolean {
  return d.getDay() === 0 || d.getDay() === 6
}

interface MonthCell {
  date: Date
  key: string
  inMonth: boolean
  today: boolean
  weekend: boolean
}

/** Monatsraster: volle Wochen von Montag bis Sonntag, 5 oder 6 Zeilen. */
export function monthGrid(anchor: Date, today: Date = new Date()): MonthCell[][] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
  const start = weekStart(first)
  const end = addDays(weekStart(last), 6)
  const rows: MonthCell[][] = []
  for (let d = start; d <= end; d = addDays(d, 7)) {
    rows.push(Array.from({ length: 7 }, (_, i) => {
      const date = addDays(d, i)
      return { date, key: iso(date), inMonth: date.getMonth() === anchor.getMonth(), today: sameDay(date, today),
        weekend: isWeekend(date) }
    }))
  }
  return rows
}

/** Sichtbarer Zeitraum [von, bis) je Ansicht, als Tage. `bis` ist exklusiv. */
export function rangeFor(mode: "month" | "week" | "day" | "list", anchor: Date): { von: string; bis: string } {
  if (mode === "month") {
    const g = monthGrid(anchor)
    return { von: g[0][0].key, bis: iso(addDays(g[g.length - 1][6].date, 1)) }
  }
  if (mode === "week") {
    const s = weekStart(anchor)
    return { von: iso(s), bis: iso(addDays(s, 7)) }
  }
  if (mode === "day") return { von: iso(anchor), bis: iso(addDays(anchor, 1)) }
  return { von: iso(anchor), bis: iso(addDays(anchor, 30)) }
}

export function shift(mode: "month" | "week" | "day" | "list", anchor: Date, dir: 1 | -1): Date {
  if (mode === "month") return addMonths(anchor, dir)
  if (mode === "week") return addDays(anchor, 7 * dir)
  if (mode === "day") return addDays(anchor, dir)
  return addDays(anchor, 30 * dir)
}

/** Erster und letzter Tag (einschließlich), an dem der Termin etwas belegt. */
export function eventDays(e: FamilyEvent): { first: string; last: string } {
  if (e.all_day) return { first: e.start_date!, last: e.end_date! }
  const first = e.start_local!.slice(0, 10)
  let last = e.end_local!.slice(0, 10)
  // Endet ein Termin genau um 00:00, gehört dieser Tag nicht mehr dazu.
  if (last > first && e.end_local!.slice(11, 16) === "00:00") last = iso(addDays(parseDay(last), -1))
  return { first, last }
}

export function eventsOnDay(events: FamilyEvent[], day: string): FamilyEvent[] {
  return events.filter((e) => {
    const { first, last } = eventDays(e)
    return first <= day && day <= last
  }).sort(compareEvents)
}

/** Ganztägige zuerst, dann nach Beginn, dann nach Titel. */
function compareEvents(a: FamilyEvent, b: FamilyEvent): number {
  if (a.all_day !== b.all_day) return a.all_day ? -1 : 1
  const sa = a.all_day ? a.start_date! : a.start_local!
  const sb = b.all_day ? b.start_date! : b.start_local!
  return sa < sb ? -1 : sa > sb ? 1 : a.title.localeCompare(b.title)
}

/** Beginn-Uhrzeit `HH:MM` eines Termins, sonst leer (ganztägig). */
export function timeOf(e: FamilyEvent): string {
  return e.all_day ? "" : e.start_local!.slice(11, 16)
}

export function minutesOfDay(local: string): number {
  return Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16))
}

/** Farbe eines Termins: eigene Farbe, sonst erste Person, sonst Kalender. */
export function eventColor(
  e: { color: string | null; persons: { color: string }[]; calendar_id: number },
  calendars: { id: number; color: string }[],
): string {
  if (e.color) return e.color
  if (e.persons.length > 0) return e.persons[0].color
  return calendars.find((c) => c.id === e.calendar_id)?.color ?? "#69d7ff"
}

/** Termine eines Tages, höchstens `max` sichtbar; der Rest als Zahl für „+ N weitere“. */
export function splitVisible<T>(items: T[], max = 3): { shown: T[]; more: number } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max) }
}

/** Schmale Bildschirme (unter 640 px) zeigen statt des Monatsrasters die Liste. */
const NARROW_PX = 640
export function effectiveView<T extends string>(mode: T, width: number): T | "list" {
  return width < NARROW_PX && mode === "month" ? "list" : mode
}

/** Standard-Ende eines neuen Termins: eine Stunde nach dem Beginn (Mitternacht wird übersprungen). */
export function plusHour(local: string): string {
  const [date, time] = local.split("T")
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + 60
  if (minutes >= 24 * 60) return `${date}T23:59`
  return `${date}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}
