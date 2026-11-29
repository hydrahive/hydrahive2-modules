import { describe, expect, it } from "vitest"
import {
  blankForm, formFromEvent, moveStart, seriesDropsExceptions, seriesFieldsChanged, toCreateBody, toOccurrenceBody, toSeriesBody, toUpdateBody,
  validateForm,
} from "./eventForm"
import { filterEvents, initialHidden } from "./filters"
import { clipToDay, placeEvents } from "./layout"
import { isoWeek } from "./format"
import { NO_REPEAT } from "./recurrence"
import { texts } from "./texts"
import type { CalendarInfo, FamilyEvent } from "./types"

function ev(over: Partial<FamilyEvent>): FamilyEvent {
  return {
    id: 7, uid: "u", calendar_id: 1, title: "Sport", location: "", note: "", color: null, display_color: "#000000",
    visibility: "all", mine: true, persons: [{ id: 2, name: "Mia", color: "#f472b6" }], rrule: null, recurring: false,
    occurrence_key: null, moved: false, all_day: false, start_local: "2026-12-07T17:00", end_local: "2026-12-07T18:00", ...over,
  }
}

describe("Termin-Formular", () => {
  it("neuer Termin: Standardwerte, Stunde Dauer, Person und Kalender vorbelegt", () => {
    const f = blankForm("2026-12-07", { calendarId: 3, personId: 2 })
    expect(f).toMatchObject({ startDate: "2026-12-07", startTime: "09:00", endTime: "10:00", calendarId: 3, personIds: [2], visibility: "all" })
    expect(f.repeat).toEqual(NO_REPEAT)
  })

  it("Klick ins Zeitraster übernimmt die Uhrzeit", () => {
    expect(blankForm("2026-12-07", { calendarId: 1, time: "14:30" })).toMatchObject({ startTime: "14:30", endTime: "15:30" })
  })

  it("Prüfung: Titel, Kalender, Ende nach Beginn", () => {
    const f = blankForm("2026-12-07", { calendarId: 1 })
    expect(validateForm(f)).toBe("titleRequired")
    expect(validateForm({ ...f, title: "  " })).toBe("titleRequired")
    expect(validateForm({ ...f, title: "A", calendarId: null })).toBe("calendarRequired")
    expect(validateForm({ ...f, title: "A", endTime: "08:00" })).toBe("endBeforeStart")
    expect(validateForm({ ...f, title: "A" })).toBeNull()
    expect(validateForm({ ...f, title: "A", allDay: true, endDate: "2026-12-06" })).toBe("endBeforeStart")
  })

  it("Beginn verschieben nimmt das Ende mit (Dauer bleibt), auch über Mitternacht", () => {
    const f = { ...blankForm("2026-12-07", { calendarId: 1 }), title: "A" }
    const g = moveStart(f, "2026-12-08", "23:30")
    expect(g).toMatchObject({ startDate: "2026-12-08", startTime: "23:30", endDate: "2026-12-09", endTime: "00:30" })
  })

  it("ganztägig: mehrtägige Dauer bleibt beim Verschieben", () => {
    const f = { ...blankForm("2026-12-24", { calendarId: 1, allDay: true }), endDate: "2026-12-26" }
    expect(moveStart(f, "2026-12-30", f.startTime)).toMatchObject({ startDate: "2026-12-30", endDate: "2027-01-01" })
  })

  it("wöchentlich mit genau dem Beginn-Wochentag zieht beim Verschieben mit", () => {
    const f = { ...blankForm("2026-12-07", { calendarId: 1 }), repeat: { ...NO_REPEAT, freq: "weekly" as const, days: ["MO" as const] } }
    expect(moveStart(f, "2026-12-09", f.startTime).repeat.days).toEqual(["WE"])
    const mehrere = { ...f, repeat: { ...f.repeat, days: ["MO" as const, "FR" as const] } }
    expect(moveStart(mehrere, "2026-12-09", f.startTime).repeat.days).toEqual(["MO", "FR"])
  })

  it("Anlegen: Zeit, Personen und Regel im Body; ganztägig sendet Daten statt Uhrzeiten", () => {
    const f = { ...blankForm("2026-12-07", { calendarId: 1, personId: 2 }), title: " Zahnarzt ", repeat: { ...NO_REPEAT, freq: "daily" as const } }
    expect(toCreateBody(f)).toMatchObject({
      calendar_id: 1, title: "Zahnarzt", all_day: false, start_local: "2026-12-07T09:00", end_local: "2026-12-07T10:00",
      start_date: null, person_ids: [2], rrule: "FREQ=DAILY", color: null, visibility: "all",
    })
    expect(toCreateBody({ ...f, allDay: true })).toMatchObject({ all_day: true, start_date: "2026-12-07", end_date: "2026-12-07", start_local: null })
  })

  it("Formular aus Termin und zurück ergibt keine Änderung", () => {
    const e = ev({ rrule: "FREQ=WEEKLY;BYDAY=MO", recurring: true, occurrence_key: "2026-12-07T17:00:00" })
    expect(toUpdateBody(formFromEvent(e), e)).toEqual({})
    expect(toOccurrenceBody(formFromEvent(e), e)).toEqual({})
  })

  it("Ändern sendet nur geänderte Felder; Zeit nur bei Zeitänderung", () => {
    const e = ev({})
    const f = { ...formFromEvent(e), title: "Handball", note: "Halle 2" }
    expect(toUpdateBody(f, e)).toEqual({ title: "Handball", note: "Halle 2" })
    expect(toUpdateBody({ ...f, endTime: "19:00" }, e)).toMatchObject({ start_local: "2026-12-07T17:00", end_local: "2026-12-07T19:00" })
  })

  it("Farbe zurücknehmen und Wiederholung entfernen schicken die clear-Felder", () => {
    const e = ev({ color: "#ff0000", rrule: "FREQ=DAILY", recurring: true })
    const f = { ...formFromEvent(e), color: null, repeat: { ...NO_REPEAT } }
    expect(toUpdateBody(f, e)).toEqual({ clear_color: true, clear_rrule: true })
  })

  it("Personen: Reihenfolge egal, Änderung wird gesendet", () => {
    const e = ev({ persons: [{ id: 1, name: "A", color: "#111111" }, { id: 2, name: "B", color: "#222222" }] })
    expect(toUpdateBody({ ...formFromEvent(e), personIds: [2, 1] }, e)).toEqual({})
    expect(toUpdateBody({ ...formFromEvent(e), personIds: [2] }, e)).toEqual({ person_ids: [2] })
  })

  it("„Nur dieser Termin“: nur Titel, Ort, Notiz, Farbe und Zeit", () => {
    const e = ev({ recurring: true, rrule: "FREQ=WEEKLY", occurrence_key: "2026-12-14T17:00:00",
      start_local: "2026-12-14T17:00", end_local: "2026-12-14T18:00" })
    const f = { ...formFromEvent(e), title: "Sport (Halle)", startTime: "18:00", endTime: "19:00", personIds: [] }
    expect(toOccurrenceBody(f, e)).toEqual({ title: "Sport (Halle)", start_local: "2026-12-14T18:00", end_local: "2026-12-14T19:00" })
    expect(seriesFieldsChanged(f, e)).toBe(true)
    expect(seriesFieldsChanged({ ...f, personIds: [2] }, e)).toBe(false)
  })

  it("„Ganze Serie“ warnt nur, wenn Zeit oder Wiederholung die Ausnahmen kosten", () => {
    const occ = ev({ recurring: true, rrule: "FREQ=WEEKLY", occurrence_key: "2026-12-21T17:00:00",
      start_local: "2026-12-21T17:00", end_local: "2026-12-21T18:00" })
    const f = formFromEvent(occ)
    expect(seriesDropsExceptions({ ...f, title: "Neu" }, occ)).toBe(false)
    expect(seriesDropsExceptions({ ...f, startTime: "18:00" }, occ)).toBe(true)
    expect(seriesDropsExceptions({ ...f, repeat: NO_REPEAT }, occ)).toBe(true)
  })

  it("„Ganze Serie“: Zeitverschiebung wird auf den Stammtermin übertragen, nicht auf das Vorkommen", () => {
    const master = ev({ recurring: true, rrule: "FREQ=WEEKLY", start_local: "2026-12-07T17:00", end_local: "2026-12-07T18:00" })
    const occ = ev({ recurring: true, rrule: "FREQ=WEEKLY", occurrence_key: "2026-12-21T17:00:00",
      start_local: "2026-12-21T17:00", end_local: "2026-12-21T18:00" })
    const f = { ...formFromEvent(occ), startTime: "18:30", endTime: "20:00" }
    expect(toSeriesBody(f, occ, master)).toMatchObject({ start_local: "2026-12-07T18:30", end_local: "2026-12-07T20:00" })
    // Nur der Titel geändert: keine Zeitfelder, damit die Ausnahmen der Serie nicht gelöscht werden.
    expect(toSeriesBody({ ...formFromEvent(occ), title: "Neu" }, occ, master)).toEqual({ title: "Neu" })
  })
})

describe("Filter der Seitenleiste", () => {
  const cals = [{ id: 1, sichtbar: true }, { id: 2, sichtbar: false }] as CalendarInfo[]
  it("ohne gemerkte Wahl gelten die Server-Angaben, sonst die gemerkte", () => {
    expect(initialHidden(cals, null)).toEqual([2])
    expect(initialHidden(cals, "[1]")).toEqual([1])
    expect(initialHidden(cals, "kaputt{")).toEqual([2])
    expect(initialHidden(cals, '{"a":1}')).toEqual([2])
  })
  it("ausgeblendete Kalender entfallen, Personenwahl behält nur passende Termine", () => {
    const a = ev({ id: 1, calendar_id: 1, persons: [{ id: 1, name: "A", color: "#111111" }] })
    const b = ev({ id: 2, calendar_id: 2, persons: [{ id: 1, name: "A", color: "#111111" }] })
    const c = ev({ id: 3, calendar_id: 1, persons: [{ id: 2, name: "B", color: "#222222" }] })
    expect(filterEvents([a, b, c], [2], []).map((e) => e.id)).toEqual([1, 3])
    expect(filterEvents([a, b, c], [], [2]).map((e) => e.id)).toEqual([3])
    expect(filterEvents([a, b, c], [2], [1]).map((e) => e.id)).toEqual([1])
  })
})

describe("Zeitraster-Anordnung", () => {
  it("Termine auf den Tag zugeschnitten, mindestens 30 Minuten hoch", () => {
    expect(clipToDay(ev({ start_local: "2026-12-07T10:00", end_local: "2026-12-07T10:10" }), "2026-12-07")).toEqual({ start: 600, end: 630 })
    expect(clipToDay(ev({ start_local: "2026-12-07T22:00", end_local: "2026-12-08T02:00" }), "2026-12-07")).toEqual({ start: 1320, end: 1440 })
    expect(clipToDay(ev({ start_local: "2026-12-07T22:00", end_local: "2026-12-08T02:00" }), "2026-12-08")).toEqual({ start: 0, end: 120 })
  })
  it("Termin bis genau 00:00 des Folgetags belegt den Folgetag nicht (wie eventDays)", () => {
    const e = ev({ start_local: "2026-12-07T22:00", end_local: "2026-12-08T00:00" })
    expect(clipToDay(e, "2026-12-07")).toEqual({ start: 1320, end: 1440 })
    expect(clipToDay(e, "2026-12-08")).toEqual({ start: 0, end: 0 })
    expect(placeEvents([e], "2026-12-08")).toEqual([])
    expect(placeEvents([e], "2026-12-07").length).toBe(1)
    // Gegenprobe: ein Termin bis 00:30 gehört am Folgetag weiter dazu
    expect(clipToDay(ev({ start_local: "2026-12-07T22:00", end_local: "2026-12-08T00:30" }), "2026-12-08")).toEqual({ start: 0, end: 30 })
    // Gegenprobe: ein Termin, der um 00:00 beginnt und endet, behält seinen Mindestblock
    expect(clipToDay(ev({ start_local: "2026-12-08T00:00", end_local: "2026-12-08T00:00" }), "2026-12-08")).toEqual({ start: 0, end: 30 })
  })
  it("überschneidende Termine stehen nebeneinander, getrennte nicht", () => {
    const a = ev({ id: 1, start_local: "2026-12-07T09:00", end_local: "2026-12-07T11:00" })
    const b = ev({ id: 2, start_local: "2026-12-07T10:00", end_local: "2026-12-07T12:00" })
    const c = ev({ id: 3, start_local: "2026-12-07T13:00", end_local: "2026-12-07T14:00" })
    const placed = placeEvents([a, b, c], "2026-12-07")
    const by = (id: number) => placed.find((p) => p.event.id === id)!
    expect([by(1).col, by(1).cols, by(2).col, by(2).cols]).toEqual([0, 2, 1, 2])
    expect([by(3).col, by(3).cols]).toEqual([0, 1])
  })
  it("ganztägige gehören nicht ins Zeitraster", () => {
    expect(placeEvents([ev({ all_day: true, start_date: "2026-12-07", end_date: "2026-12-07" })], "2026-12-07")).toEqual([])
  })
})

describe("Kalenderwoche", () => {
  it("ISO-Wochen, auch am Jahreswechsel", () => {
    expect(isoWeek(new Date(2026, 11, 7))).toBe(50)
    expect(isoWeek(new Date(2026, 11, 31))).toBe(53)
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53)
    expect(isoWeek(new Date(2027, 0, 4))).toBe(1)
  })
})

describe("Texte", () => {
  const keys = (o: unknown, prefix = ""): string[] =>
    Object.entries(o as Record<string, unknown>).flatMap(([k, v]) =>
      v && typeof v === "object" && !Array.isArray(v) ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`])
  it("Deutsch und Englisch haben dieselben Schlüssel, nichts ist leer", () => {
    expect(keys(texts.en).sort()).toEqual(keys(texts.de).sort())
    const leer = (o: unknown): string[] => Object.entries(o as Record<string, unknown>).flatMap(([k, v]) =>
      typeof v === "string" ? (v.trim() === "" ? [k] : []) : v && typeof v === "object" ? leer(v) : [])
    expect([...leer(texts.de), ...leer(texts.en)]).toEqual([])
  })
  it("Wochentage: sieben je Sprache", () => {
    expect(texts.de.weekdays).toHaveLength(7)
    expect(texts.en.weekdays).toHaveLength(7)
  })
  it("Platzhalter stimmen in beiden Sprachen überein", () => {
    const flat = (o: unknown): Record<string, string> => Object.fromEntries(
      keys(o).map((k) => [k, k.split(".").reduce<unknown>((x, p) => (x as Record<string, unknown>)[p], o) as string]))
    const de = flat(texts.de), en = flat(texts.en)
    for (const k of Object.keys(de)) {
      const ph = (s: unknown) => (typeof s === "string" ? (s.match(/\{\{\w+\}\}/g) ?? []).sort().join() : "")
      expect(ph(en[k]), k).toBe(ph(de[k]))
    }
  })
})
