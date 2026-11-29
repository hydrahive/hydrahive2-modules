import { describe, expect, it } from "vitest"
import {
  addMonths, dayChanged, effectiveView, eventColor, eventDays, eventsOnDay, familyNow, iso, monthGrid, plusHour, rangeFor, shift,
  splitVisible, weekStart,
} from "./dates"
import { buildRule, dayCodeOf, NO_REPEAT, parseRule, type RepeatChoice } from "./recurrence"
import type { FamilyEvent } from "./types"

const day = (s: string) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))

function ev(over: Partial<FamilyEvent>): FamilyEvent {
  return {
    id: 1, uid: "u", calendar_id: 1, title: "T", location: "", note: "", color: null, display_color: "#000000",
    visibility: "all", mine: true, persons: [], rrule: null, recurring: false, occurrence_key: null, moved: false,
    all_day: false, start_local: "2026-12-01T10:00", end_local: "2026-12-01T11:00", ...over,
  }
}

describe("Monatsraster", () => {
  it("beginnt am Montag und endet am Sonntag, volle Wochen", () => {
    const g = monthGrid(day("2026-12-15"), day("2026-12-15"))
    expect(g.every((row) => row.length === 7)).toBe(true)
    expect(g[0][0].date.getDay()).toBe(1)
    expect(g[g.length - 1][6].date.getDay()).toBe(0)
  })

  it("Dezember 2026: Raster startet am 30.11. und endet am 3.1.", () => {
    const g = monthGrid(day("2026-12-15"), day("2026-12-15"))
    expect(g[0][0].key).toBe("2026-11-30")
    expect(g[0][0].inMonth).toBe(false)
    expect(g[0][1].key).toBe("2026-12-01")
    expect(g[0][1].inMonth).toBe(true)
    expect(g[g.length - 1][6].key).toBe("2027-01-03")
    expect(g.length).toBe(5)
  })

  it("Monatswechsel: Tage der Nachbarmonate sind als solche markiert", () => {
    const flat = monthGrid(day("2027-02-10"), day("2027-02-10")).flat()
    expect(flat.filter((c) => c.inMonth).length).toBe(28)
    expect(flat.filter((c) => !c.inMonth).every((c) => c.key < "2027-02-01" || c.key > "2027-02-28")).toBe(true)
  })

  it("ein Monat kann sechs Zeilen haben (Mai 2027 beginnt am Samstag)", () => {
    expect(monthGrid(day("2027-05-10")).length).toBe(6)
  })

  it("heute und Wochenenden sind markiert", () => {
    const flat = monthGrid(day("2026-12-15"), day("2026-12-15")).flat()
    expect(flat.filter((c) => c.today).map((c) => c.key)).toEqual(["2026-12-15"])
    expect(flat.filter((c) => c.weekend).every((c) => [0, 6].includes(c.date.getDay()))).toBe(true)
    expect(flat.filter((c) => c.weekend).length).toBe(10)
  })

  it("„+ N weitere“: höchstens drei sichtbar, der Rest als Zahl", () => {
    expect(splitVisible([1, 2])).toEqual({ shown: [1, 2], more: 0 })
    expect(splitVisible([1, 2, 3])).toEqual({ shown: [1, 2, 3], more: 0 })
    expect(splitVisible([1, 2, 3, 4, 5, 6])).toEqual({ shown: [1, 2, 3], more: 3 })
  })
})

describe("Zeiträume und Navigation", () => {
  it("Wochenbeginn ist Montag, auch für einen Sonntag", () => {
    expect(iso(weekStart(day("2026-12-06")))).toBe("2026-11-30")
    expect(iso(weekStart(day("2026-12-07")))).toBe("2026-12-07")
  })

  it("Bereich je Ansicht ist halboffen", () => {
    expect(rangeFor("day", day("2026-12-05"))).toEqual({ von: "2026-12-05", bis: "2026-12-06" })
    expect(rangeFor("week", day("2026-12-05"))).toEqual({ von: "2026-11-30", bis: "2026-12-07" })
    expect(rangeFor("month", day("2026-12-05"))).toEqual({ von: "2026-11-30", bis: "2027-01-04" })
    expect(rangeFor("list", day("2026-12-05"))).toEqual({ von: "2026-12-05", bis: "2027-01-04" })
  })

  it("Pfeile gehen einen Monat, eine Woche, einen Tag, 30 Tage", () => {
    expect(iso(shift("month", day("2026-12-15"), 1))).toBe("2027-01-15")
    expect(iso(shift("week", day("2026-12-15"), -1))).toBe("2026-12-08")
    expect(iso(shift("day", day("2026-12-31"), 1))).toBe("2027-01-01")
    expect(iso(shift("list", day("2026-12-15"), 1))).toBe("2027-01-14")
  })

  it("Monatssprung klemmt am Monatsende (31.1. + 1 Monat = 28.2.)", () => {
    expect(iso(addMonths(day("2027-01-31"), 1))).toBe("2027-02-28")
    expect(iso(addMonths(day("2028-01-31"), 1))).toBe("2028-02-29")
  })
})

describe("Termine auf Tagen", () => {
  it("mehrtägig ganztägig liegt auf jedem Tag", () => {
    const e = ev({ all_day: true, start_date: "2026-12-24", end_date: "2026-12-26" })
    expect(eventsOnDay([e], "2026-12-25")).toHaveLength(1)
    expect(eventsOnDay([e], "2026-12-27")).toHaveLength(0)
  })

  it("endet ein Termin um 00:00, gehört dieser Tag nicht mehr dazu", () => {
    const e = ev({ start_local: "2026-12-01T22:00", end_local: "2026-12-02T00:00" })
    expect(eventDays(e)).toEqual({ first: "2026-12-01", last: "2026-12-01" })
    const f = ev({ start_local: "2026-12-01T22:00", end_local: "2026-12-02T01:00" })
    expect(eventDays(f)).toEqual({ first: "2026-12-01", last: "2026-12-02" })
  })

  it("Ganztägige stehen vor Terminen mit Uhrzeit, diese nach Beginn", () => {
    const a = ev({ id: 1, title: "B", start_local: "2026-12-01T14:00", end_local: "2026-12-01T15:00" })
    const b = ev({ id: 2, title: "A", start_local: "2026-12-01T09:00", end_local: "2026-12-01T10:00" })
    const c = ev({ id: 3, title: "Ganztag", all_day: true, start_date: "2026-12-01", end_date: "2026-12-01" })
    expect(eventsOnDay([a, b, c], "2026-12-01").map((e) => e.title)).toEqual(["Ganztag", "A", "B"])
  })

  it("neuer Termin endet eine Stunde später, nie nach Mitternacht", () => {
    expect(plusHour("2026-12-01T10:00")).toBe("2026-12-01T11:00")
    expect(plusHour("2026-12-01T23:30")).toBe("2026-12-01T23:59")
  })
})

describe("Farbe", () => {
  const cals = [{ id: 1, color: "#111111" }, { id: 2, color: "#222222" }]
  it("eigene Farbe vor Person vor Kalender", () => {
    expect(eventColor({ color: "#ff0000", persons: [{ color: "#00ff00" }], calendar_id: 1 }, cals)).toBe("#ff0000")
    expect(eventColor({ color: null, persons: [{ color: "#00ff00" }, { color: "#0000ff" }], calendar_id: 1 }, cals))
      .toBe("#00ff00")
    expect(eventColor({ color: null, persons: [], calendar_id: 2 }, cals)).toBe("#222222")
  })
  it("unbekannter Kalender fällt auf die Standardfarbe zurück", () => {
    expect(eventColor({ color: null, persons: [], calendar_id: 99 }, cals)).toBe("#69d7ff")
  })
})

describe("Schmale Bildschirme", () => {
  it("unter 640 px wird aus Monat die Liste, andere Ansichten bleiben", () => {
    expect(effectiveView("month", 639)).toBe("list")
    expect(effectiveView("month", 640)).toBe("month")
    expect(effectiveView("week", 400)).toBe("week")
    expect(effectiveView("day", 400)).toBe("day")
    expect(effectiveView("list", 400)).toBe("list")
  })
})

describe("Wiederholung: Auswahl → RRULE", () => {
  const base: RepeatChoice = { ...NO_REPEAT }
  it("nie → keine Regel", () => expect(buildRule(base)).toBeNull())
  it("täglich, wöchentlich, monatlich, jährlich", () => {
    expect(buildRule({ ...base, freq: "daily" })).toBe("FREQ=DAILY")
    expect(buildRule({ ...base, freq: "weekly" })).toBe("FREQ=WEEKLY")
    expect(buildRule({ ...base, freq: "monthly" })).toBe("FREQ=MONTHLY")
    expect(buildRule({ ...base, freq: "yearly" })).toBe("FREQ=YEARLY")
  })
  it("Intervall und Wochentage (in Wochenreihenfolge, egal wie angeklickt)", () => {
    expect(buildRule({ ...base, freq: "weekly", interval: 2, days: ["FR", "MO", "WE"] }))
      .toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR")
  })
  it("Wochentage zählen nur bei wöchentlich, letzter Tag nur bei monatlich", () => {
    expect(buildRule({ ...base, freq: "daily", days: ["MO"], lastDay: true })).toBe("FREQ=DAILY")
    expect(buildRule({ ...base, freq: "monthly", lastDay: true })).toBe("FREQ=MONTHLY;BYMONTHDAY=-1")
  })
  it("Ende am Datum oder nach N Mal, nie beides", () => {
    expect(buildRule({ ...base, freq: "daily", end: "until", until: "2027-01-31" })).toBe("FREQ=DAILY;UNTIL=20270131")
    expect(buildRule({ ...base, freq: "daily", end: "count", count: 5 })).toBe("FREQ=DAILY;COUNT=5")
    expect(buildRule({ ...base, freq: "daily", end: "until", until: "" })).toBe("FREQ=DAILY")
  })
  it("Werte werden in den erlaubten Bereich geklemmt", () => {
    expect(buildRule({ ...base, freq: "daily", interval: 500 })).toBe("FREQ=DAILY;INTERVAL=99")
    expect(buildRule({ ...base, freq: "daily", interval: 0 })).toBe("FREQ=DAILY")
    expect(buildRule({ ...base, freq: "daily", end: "count", count: 99999 })).toBe("FREQ=DAILY;COUNT=1000")
  })
})

describe("Wiederholung: RRULE → Auswahl (Rückweg)", () => {
  it("leer und unbekannt → nie", () => {
    expect(parseRule(null).freq).toBe("none")
    expect(parseRule("").freq).toBe("none")
    expect(parseRule("FREQ=HOURLY").freq).toBe("none")
  })
  it("liest Wochentage, Intervall, Ende", () => {
    const c = parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270131")
    expect(c).toMatchObject({ freq: "weekly", interval: 2, days: ["MO", "WE"], end: "until", until: "2027-01-31" })
    expect(parseRule("FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=4"))
      .toMatchObject({ freq: "monthly", lastDay: true, end: "count", count: 4 })
  })
  it("Hin und zurück ergibt dieselbe Regel", () => {
    for (const rule of ["FREQ=DAILY", "FREQ=WEEKLY;BYDAY=TU,TH", "FREQ=WEEKLY;INTERVAL=3;BYDAY=SA;COUNT=8",
      "FREQ=MONTHLY;BYMONTHDAY=-1", "FREQ=YEARLY;UNTIL=20301231", "FREQ=MONTHLY;INTERVAL=2;COUNT=6"]) {
      expect(buildRule(parseRule(rule))).toBe(rule)
    }
  })
  it("Wochentag-Kürzel eines Datums", () => {
    expect(dayCodeOf("2026-12-07")).toBe("MO")
    expect(dayCodeOf("2026-12-13")).toBe("SU")
  })
})

describe("Heute in der Zeitzone der Familie", () => {
  it("23:30 UTC ist in Berlin schon der nächste Tag, in New York noch derselbe", () => {
    const instant = new Date(Date.UTC(2026, 11, 7, 23, 30))
    const berlin = familyNow("Europe/Berlin", instant)
    expect(iso(berlin)).toBe("2026-12-08")
    expect(berlin.getHours()).toBe(0)
    expect(berlin.getMinutes()).toBe(30)
    expect(iso(familyNow("America/New_York", instant))).toBe("2026-12-07")
  })
  it("ohne oder mit kaputter Zone bleibt die Browserzeit", () => {
    const instant = new Date(Date.UTC(2026, 11, 7, 12, 0))
    expect(familyNow(undefined, instant)).toBe(instant)
    expect(familyNow("Mond/Krater", instant)).toBe(instant)
  })
})

describe("Tageswechsel (Minutentakt der Seite)", () => {
  it("gleicher Tag: nein; nach Mitternacht: ja", () => {
    expect(dayChanged("2026-12-07", "Europe/Berlin", new Date("2026-12-07T22:59:00Z"))).toBe(false)  // 23:59 Berlin
    expect(dayChanged("2026-12-07", "Europe/Berlin", new Date("2026-12-07T23:00:00Z"))).toBe(true)   // 00:00 Berlin
    expect(dayChanged("2026-12-08", "Europe/Berlin", new Date("2026-12-07T23:00:00Z"))).toBe(false)
  })
  it("zählt die Zeitzone der Familie, nicht die des Browsers", () => {
    const now = new Date("2026-12-07T23:30:00Z")       // Berlin 00:30 am 8., New York 18:30 am 7.
    expect(dayChanged("2026-12-07", "America/New_York", now)).toBe(false)
    expect(dayChanged("2026-12-07", "Europe/Berlin", now)).toBe(true)
  })
})
