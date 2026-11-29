/** Filter der Seitenleiste: ausgeblendete Kalender und gewählte Personen. Rein im Browser, ohne neue Abfrage. */
import type { CalendarInfo, FamilyEvent } from "./types"

const STORE_KEY = "familie.hiddenCalendars"

/** Ohne gemerkte Wahl sind die vom Server als „nicht sichtbar“ markierten Kalender ausgeblendet. */
export function initialHidden(calendars: CalendarInfo[], stored: string | null): number[] {
  if (stored) {
    try {
      const parsed = JSON.parse(stored)
      if (Array.isArray(parsed)) return parsed.filter((x): x is number => typeof x === "number")
    } catch { /* kaputter Eintrag: wie nicht vorhanden */ }
  }
  return calendars.filter((c) => !c.sichtbar).map((c) => c.id)
}

export function loadHidden(calendars: CalendarInfo[]): number[] {
  let stored: string | null = null
  try { stored = localStorage.getItem(STORE_KEY) } catch { /* Speicher gesperrt */ }
  return initialHidden(calendars, stored)
}

export function saveHidden(ids: number[]): void {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(ids)) } catch { /* Speicher gesperrt: Wahl gilt nur bis zum Neuladen */ }
}

/** Termine eines ausgeblendeten Kalenders entfallen; mit Personenwahl bleiben nur Termine mit einer dieser Personen. */
export function filterEvents(events: FamilyEvent[], hiddenCalendars: number[], personIds: number[]): FamilyEvent[] {
  return events.filter((e) => {
    if (hiddenCalendars.includes(e.calendar_id)) return false
    if (personIds.length === 0) return true
    return e.persons.some((p) => personIds.includes(p.id))
  })
}
