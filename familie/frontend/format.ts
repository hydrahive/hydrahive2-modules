/** Anzeige-Texte für Datum und Zeit, nach Sprache der Oberfläche. */
import { addDays, parseDay, weekStart } from "./dates"
import type { ViewMode } from "./types"

const loc = (lang: string) => (lang.startsWith("de") ? "de-DE" : "en-GB")

export function monthTitle(d: Date, lang: string): string {
  return new Intl.DateTimeFormat(loc(lang), { month: "long", year: "numeric" }).format(d)
}

export function dayTitle(d: Date, lang: string): string {
  return new Intl.DateTimeFormat(loc(lang), { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d)
}

export function dayShort(d: Date, lang: string): string {
  return new Intl.DateTimeFormat(loc(lang), { weekday: "short", day: "numeric", month: "short" }).format(d)
}

/** ISO-Kalenderwoche (Montag-Woche, Donnerstag entscheidet). */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  const first = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((t.getTime() - first.getTime()) / 864e5 + 1) / 7)
}

/** Titel in der Kopfleiste je Ansicht. */
export function headTitle(mode: ViewMode, anchor: Date, lang: string): string {
  if (mode === "day") return dayTitle(anchor, lang)
  if (mode === "week") {
    const a = weekStart(anchor)
    const b = addDays(a, 6)
    const f = new Intl.DateTimeFormat(loc(lang), { day: "numeric", month: a.getMonth() === b.getMonth() ? undefined : "short" })
    return `${f.format(a)} – ${new Intl.DateTimeFormat(loc(lang), { day: "numeric", month: "short", year: "numeric" }).format(b)}`
  }
  return monthTitle(anchor, lang)
}

export function hourLabel(h: number): string {
  return `${String(h).padStart(2, "0")}:00`
}

/** Tageskopf der Liste/Agenda. */
export function agendaDay(key: string, lang: string): string {
  return dayTitle(parseDay(key), lang)
}
