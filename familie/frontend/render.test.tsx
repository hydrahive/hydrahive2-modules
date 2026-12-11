// Oberfläche ohne Browser: statisch gerendert, wie bei den anderen Modulen (kein jsdom im Kern).
import { createInstance } from "i18next"
import { renderToStaticMarkup } from "react-dom/server"
import { I18nextProvider, initReactI18next } from "react-i18next"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/features/vault/vaultStore", () => ({ useVaultStore: { getState: () => ({ token: null, setToken: () => {}, requestUnlock: () => {} }) } }))

import { AgendaView } from "./AgendaView"
import { CalendarToolbar } from "./CalendarToolbar"
import { MonthView } from "./MonthView"
import { RepeatPicker } from "./RepeatPicker"
import { SeriesChoiceDialog } from "./SeriesChoiceDialog"
import { Sidebar } from "./Sidebar"
import { TimeGridView } from "./TimeGridView"
import { TodayTile } from "./TodayTile"
import { VisibilityPicker } from "./VisibilityPicker"
import { NO_REPEAT } from "./recurrence"
import { texts } from "./texts"
import type { CalendarInfo, FamilyEvent, Person } from "./types"

function i18nFor(lng: "de" | "en") {
  const i = createInstance()
  void i.use(initReactI18next).init({ lng, fallbackLng: "de", resources: { de: { familie: texts.de }, en: { familie: texts.en } },
    ns: ["familie"], defaultNS: "familie", interpolation: { escapeValue: false }, initAsync: false })
  return i
}
const html = (node: React.ReactNode, lng: "de" | "en" = "de") => renderToStaticMarkup(<I18nextProvider i18n={i18nFor(lng)}>{node}</I18nextProvider>)

const cals: CalendarInfo[] = [
  { id: 1, name: "Familie", color: "#69d7ff", sichtbar: true, kind: "local", url: null, last_fetch: null, last_error: null },
  { id: 2, name: "Schule", color: "#facc15", sichtbar: false, kind: "local", url: null, last_fetch: null, last_error: null },
]
const persons: Person[] = [{ id: 1, name: "Mia", color: "#f472b6", sort: 0, user_id: null, username: null, linked: false }]

function ev(id: number, over: Partial<FamilyEvent> = {}): FamilyEvent {
  return { id, uid: `u${id}`, calendar_id: 1, title: `Termin ${id}`, location: "", note: "", color: null, display_color: "#69d7ff",
    visibility: "all", mine: true, persons: [], rrule: null, recurring: false, occurrence_key: null, moved: false, all_day: false,
    start_local: "2026-12-07T10:00", end_local: "2026-12-07T11:00", ...over }
}
const noop = () => {}

describe("Monatsansicht", () => {
  const five = [1, 2, 3, 4, 5].map((i) => ev(i, { start_local: `2026-12-07T0${i}:00`, end_local: `2026-12-07T0${i}:30` }))
  const out = html(<MonthView anchor={new Date(2026, 11, 15)} events={five} calendars={cals} onOpen={noop} onNewOn={noop} onOpenDay={noop} />)

  it("zeigt Mo–So als Kopf und 35 Tageszellen im Dezember 2026", () => {
    expect(out).toContain(">Mo<")
    expect(out).toContain(">So<")
    expect((out.match(/role="button"/g) ?? []).length).toBe(35)
  })
  it("zeigt höchstens 3 Chips und „+ 2 weitere“, mit Uhrzeit vor dem Titel", () => {
    expect((out.match(/Termin \d<\/span>/g) ?? []).length).toBe(3)
    expect(out).toContain("+ 2 weitere")
    expect(out).toContain("01:00</span>")
  })
  it("englisch: „+ 2 more“", () => {
    expect(html(<MonthView anchor={new Date(2026, 11, 15)} events={five} calendars={cals} onOpen={noop} onNewOn={noop} onOpenDay={noop} />, "en")).toContain("+ 2 more")
  })
  it("Serien-Termine tragen das Symbol", () => {
    const o = html(<MonthView anchor={new Date(2026, 11, 15)} events={[ev(9, { recurring: true })]} calendars={cals} onOpen={noop} onNewOn={noop} onOpenDay={noop} />)
    expect(o).toContain("lucide-repeat")
  })
  it("Chip-Farbe: eigene Farbe schlägt Person und Kalender", () => {
    const o = html(<MonthView anchor={new Date(2026, 11, 15)} events={[ev(9, { color: "#ff0000", persons: [{ id: 1, name: "Mia", color: "#00ff00" }] })]}
      calendars={cals} onOpen={noop} onNewOn={noop} onOpenDay={noop} />)
    expect(o).toContain("border-left-color:#ff0000")
  })
  it("Tageszellen sind für Screenreader beschriftet", () => {
    expect(out).toContain('aria-label="Neuer Termin am ')
    expect(out).toContain('aria-label="Tag öffnen: ')
  })
  it("lange Titel brechen im Monat auf zwei Zeilen um statt abgeschnitten zu werden", () => {
    expect(out).toContain("line-clamp-2")
    const grid = html(<TimeGridView mode="week" anchor={new Date(2026, 11, 7)} events={five} calendars={cals} onOpen={noop} onNewAt={noop} />)
    expect(grid).not.toContain("line-clamp-2")
  })
})

describe("Woche und Tag", () => {
  it("Woche: sieben Tagesspalten, ganztägige Leiste, Stundenmarken", () => {
    const o = html(<TimeGridView mode="week" anchor={new Date(2026, 11, 7)} events={[ev(1), ev(2, { all_day: true, start_date: "2026-12-08", end_date: "2026-12-08", title: "Ausflug" })]}
      calendars={cals} onOpen={noop} onNewAt={noop} />)
    expect(o).toContain("Ganztägig")
    expect(o).toContain("Ausflug")
    expect(o).toContain("07:00")
    expect(o).toContain("23:00")
    expect(o).toContain("grid-template-columns:3.25rem repeat(7, minmax(0, 1fr))")
  })
  it("Tag: eine Spalte", () => {
    expect(html(<TimeGridView mode="day" anchor={new Date(2026, 11, 7)} events={[]} calendars={cals} onOpen={noop} onNewAt={noop} />))
      .toContain("repeat(1, minmax(0, 1fr))")
  })
  it("Jetzt-Linie nur, wenn heute sichtbar ist", () => {
    const heute = new Date()
    expect(html(<TimeGridView mode="day" anchor={heute} events={[]} calendars={cals} onOpen={noop} onNewAt={noop} />)).toContain('aria-label="Jetzt"')
    expect(html(<TimeGridView mode="day" anchor={new Date(2001, 0, 3)} events={[]} calendars={cals} onOpen={noop} onNewAt={noop} />)).not.toContain('aria-label="Jetzt"')
  })
})

describe("Liste", () => {
  it("gruppiert nach Tagen, leere Tage entfallen", () => {
    const o = html(<AgendaView from={new Date(2026, 11, 7)} to={new Date(2026, 11, 14)} events={[ev(1), ev(2, { start_local: "2026-12-10T08:00", end_local: "2026-12-10T09:00" })]}
      calendars={cals} onOpen={noop} onNewOn={noop} today={new Date(2026, 0, 1)} />)
    expect((o.match(/<h3/g) ?? []).length).toBe(2)
    expect(o).toContain("Montag")
    expect(o).toContain("Donnerstag")
    expect(o).toContain("10:00 – 11:00")
  })
})

describe("Kopfleiste", () => {
  const bar = (mode: "month" | "week", narrow: boolean) => html(<CalendarToolbar mode={mode} anchor={new Date(2026, 11, 7)} narrow={narrow} onMode={noop} onShift={noop} onToday={noop} onNew={noop} onToggleSide={noop} />)
  it("Monat/Jahr, Heute, Umschalter und „+ Termin“", () => {
    const o = bar("month", false)
    expect(o).toContain("Dezember 2026")
    expect(o).toContain(">Heute<")
    for (const l of ["Monat", "Woche", "Tag", "Liste"]) expect(o).toContain(`>${l}<`)
    expect(o).toContain("Termin</button>")
    expect(o).toContain('aria-label="Voriger Monat"')
  })
  it("Wochenansicht zeigt die Kalenderwoche", () => expect(bar("week", false)).toContain("KW 50"))
  it("schmal: der Monat wird nicht angeboten", () => {
    expect(bar("week", true)).not.toContain(">Monat<")
    expect(bar("week", true)).toContain(">Liste<")
  })
})

describe("Seitenleiste", () => {
  const side = (isAdmin: boolean, hidden: number[] = [], sel: number[] = []) =>
    html(<Sidebar calendars={cals} persons={persons} hidden={hidden} personIds={sel} isAdmin={isAdmin} onToggleCalendar={noop} onPersons={noop} onSetup={noop} />)
  it("Kalender mit Auswahlzustand, Personen als Chips", () => {
    const o = side(false, [2])
    expect(o).toContain("Familie")
    expect(o).toContain("Mia")
    expect(o).toMatch(/aria-pressed="false"[^>]*title="Einblenden"/)
  })
  it("„Familie einrichten“ nur für Admins", () => {
    expect(side(true)).toContain("Familie einrichten")
    expect(side(false)).not.toContain("Familie einrichten")
  })
  it("„Alle zeigen“ erst bei gewähltem Personen-Filter", () => {
    expect(side(false)).not.toContain("Alle zeigen")
    expect(side(false, [], [1])).toContain("Alle zeigen")
  })
})

describe("Sichtbarkeit und Serien", () => {
  it("drei Knöpfe mit Kurzerklärung der gewählten Stufe", () => {
    const o = html(<VisibilityPicker value="private" onChange={noop} />)
    for (const l of ["Alle", "Nur Beteiligte", "Privat"]) expect(o).toContain(l)
    expect(o).toContain("Nur du. Auch Admins sehen ihn nicht.")
    expect(html(<VisibilityPicker value="all" onChange={noop} />)).toContain("Alle in der Familie sehen den Termin.")
  })
  it("Rückfrage bei Serien: „Nur dieser Termin“ / „Ganze Serie“, beim Löschen mit eigenem Text", () => {
    const edit = html(<SeriesChoiceDialog mode="edit" onOnly={noop} onAll={noop} onClose={noop} />)
    expect(edit).toContain("Nur dieser Termin")
    expect(edit).toContain("Ganze Serie")
    const del = html(<SeriesChoiceDialog mode="delete" onOnly={noop} onAll={noop} onClose={noop} />)
    expect(del).toContain("Dieser Tag fällt aus, die Serie läuft weiter.")
    expect(del).toContain("Alle Termine der Serie werden gelöscht.")
  })
  it("„Nur dieser Termin“ ist gesperrt, wenn Serien-Felder geändert wurden", () => {
    const o = html(<SeriesChoiceDialog mode="edit" onlyDisabled onOnly={noop} onAll={noop} onClose={noop} />)
    expect(o).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Nur dieser Termin/s)
    expect(o).toContain("gilt nur für die ganze Serie")
  })
})

describe("Wiederholungs-Auswahl", () => {
  const pick = (v = NO_REPEAT) => html(<RepeatPicker value={v} startDay="MO" onChange={noop} />)
  it("fünf Stufen, ohne Wiederholung keine Details", () => {
    const o = pick()
    for (const l of ["Nie", "Täglich", "Wöchentlich", "Monatlich", "Jährlich"]) expect(o).toContain(`>${l}<`)
    expect(o).not.toContain("Ende")
  })
  it("wöchentlich zeigt sieben Wochentag-Knöpfe, monatlich den letzten Tag", () => {
    const w = pick({ ...NO_REPEAT, freq: "weekly", days: ["MO"] })
    for (const d of ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]) expect(w).toContain(`>${d}<`)
    expect(pick({ ...NO_REPEAT, freq: "monthly" })).toContain("Am letzten Tag des Monats")
    expect(pick({ ...NO_REPEAT, freq: "daily" })).not.toContain("An diesen Tagen")
  })
  it("Ende: Datum oder Anzahl erscheinen nur bei Wahl", () => {
    expect(pick({ ...NO_REPEAT, freq: "daily", end: "until" })).toContain('type="date"')
    expect(pick({ ...NO_REPEAT, freq: "daily", end: "count" })).toContain("Terminen")
    expect(pick({ ...NO_REPEAT, freq: "daily" })).not.toContain('type="date"')
  })
})

describe("Tastatur", () => {
  it("Enter und Leertaste lösen aus, andere Tasten und Kinder-Elemente nicht", async () => {
    const { pressKey } = await import("./keys")
    let n = 0
    const handler = pressKey(() => { n += 1 })
    const self = {}
    const fire = (key: string, target: object = self) => handler({ key, target, currentTarget: self, preventDefault: () => {} } as never)
    fire("Enter"); fire(" "); fire("a"); fire("Enter", {})
    expect(n).toBe(2)
  })
})

describe("Kachel „Heute“", () => {
  const onDay = vi.fn()
  const today = new Date(2026, 11, 7)
  const tile = (events: FamilyEvent[], lng: "de" | "en" = "de") =>
    html(<TodayTile today={today} events={events} calendars={cals} onOpen={noop} onOpenDay={onDay} />, lng)
  it("zeigt Heute und Morgen mit Terminen, Uhrzeit und Farbpunkt der ersten Person", () => {
    const o = tile([
      ev(1, { title: "Augenarzt", persons: [{ id: 1, name: "Mia", color: "#f472b6" }] }),
      ev(2, { title: "Elternabend", start_local: "2026-12-08T19:30", end_local: "2026-12-08T21:00" }),
    ])
    expect(o).toContain("Heute und morgen")
    expect(o).toContain(">Heute<")
    expect(o).toContain(">Morgen<")
    expect(o).toContain("Augenarzt")
    expect(o).toContain("10:00")
    expect(o).toContain("Elternabend")
    expect(o).toContain("19:30")
    expect(o).toContain("background-color:#f472b6")          // Farbe der ersten Person
    expect(o).toContain("Mia")
  })
  it("leere Tage sagen es ausdrücklich", () => {
    const o = tile([])
    expect(o).toContain("Heute ist nichts geplant.")
    expect(o).toContain("Morgen ist nichts geplant.")
  })
  it("ganztägig, mehrtägige Termine und englische Texte", () => {
    const o = tile([ev(3, { title: "Urlaub", all_day: true, start_date: "2026-12-06", end_date: "2026-12-08", start_local: undefined, end_local: undefined })], "en")
    expect(o).toContain("Today and tomorrow")
    expect(o).toContain("Tomorrow")
    expect((o.match(/Urlaub/g) ?? []).length).toBe(4)      // heute und morgen, je Titel-Attribut und Text
    expect(o).toContain("All day")
    expect(o).not.toContain("Nothing planned today")
  })
  it("Termine anderer Tage erscheinen nicht, ab dem fünften Termin steht „+ N weitere“", () => {
    expect(tile([ev(1, { start_local: "2026-12-09T10:00", end_local: "2026-12-09T11:00" })])).not.toContain("Termin 1")
    const six = [1, 2, 3, 4, 5, 6].map((i) => ev(i, { start_local: `2026-12-07T0${i}:00`, end_local: `2026-12-07T0${i}:30` }))
    const o = tile(six)
    expect(o).toContain("+ 2 weitere")
    expect(o).not.toContain("Termin 5<")
  })
  it("„+ N weitere“ ist ein Knopf mit Namen (öffnet den Tag), sonst kein zusätzlicher Knopf", () => {
    const six = [1, 2, 3, 4, 5, 6].map((i) => ev(i, { start_local: `2026-12-07T0${i}:00`, end_local: `2026-12-07T0${i}:30` }))
    const o = tile(six)
    expect(o).toMatch(/<button[^>]*title="Tag öffnen"[^>]*>\s*\+ 2 weitere\s*<\/button>/)
    expect((o.match(/<button/g) ?? []).length).toBe(5)         // vier Termine + „weitere“
    expect((tile([ev(1)]).match(/<button/g) ?? []).length).toBe(1)  // Gegenprobe: ohne Überhang kein „weitere“-Knopf
  })
  it("jeder Termin ist ein Knopf (Klick öffnet ihn)", () => {
    expect((tile([ev(1)]).match(/<button/g) ?? []).length).toBe(1)
  })
})
