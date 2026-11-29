// Abo-Kalender: Fehlertexte vollständig, Abo-Symbol, Einrichtung nur mit geschützter Adresse, Abo-Termine nur lesend.
import { createInstance } from "i18next"
import { renderToStaticMarkup } from "react-dom/server"
import { I18nextProvider, initReactI18next } from "react-i18next"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/features/vault/vaultStore", () => ({ useVaultStore: { getState: () => ({ token: null, setToken: () => {}, requestUnlock: () => {} }) } }))

import { FETCH_ERRORS, REQUEST_ERRORS, fetchErrorText, fetchStamp, hasLocalCalendar, hostOf, requestErrorText } from "./abo"
import { EventDialog } from "./EventDialog"
import { blankForm } from "./eventForm"
import { Sidebar } from "./Sidebar"
import { SubscriptionSection } from "./SubscriptionSection"
import { texts } from "./texts"
import type { CalendarInfo } from "./types"

function i18nFor(lng: "de" | "en") {
  const i = createInstance()
  void i.use(initReactI18next).init({ lng, fallbackLng: false, resources: { de: { familie: texts.de }, en: { familie: texts.en } },
    ns: ["familie"], defaultNS: "familie", interpolation: { escapeValue: false }, initAsync: false })
  return i
}
const html = (node: React.ReactNode, lng: "de" | "en" = "de") => renderToStaticMarkup(<I18nextProvider i18n={i18nFor(lng)}>{node}</I18nextProvider>)
const noop = () => {}

const SECRET = "https://calendar.google.com/calendar/ical/familie%40example.com/private-GEHEIM123/basic.ics"
const local: CalendarInfo = { id: 1, name: "Familie", color: "#69d7ff", sichtbar: true, kind: "local", url: null, last_fetch: null, last_error: null }
const abo = (over: Partial<CalendarInfo> = {}): CalendarInfo => ({ id: 2, name: "Schulferien", color: "#facc15", sichtbar: true, kind: "subscription",
  url: SECRET, last_fetch: "2026-12-07T09:30:00Z", last_error: null, ...over })

describe("Fehlertexte", () => {
  for (const lng of ["de", "en"] as const) {
    const t = i18nFor(lng).getFixedT(lng, "familie") as unknown as (k: string, o?: Record<string, unknown>) => string
    it(`${lng}: jeder Abruf-Fehlercode hat einen eigenen Text`, () => {
      const seen = new Set<string>()
      for (const code of FETCH_ERRORS) {
        const text = fetchErrorText(code, t)
        expect(text, code).not.toMatch(/abo\.err/)
        expect(text, code).not.toBe(fetchErrorText("gibt_es_nicht", t))      // nicht der allgemeine Text
        seen.add(text)
      }
      expect(seen.size).toBeGreaterThanOrEqual(FETCH_ERRORS.length - 1)      // ics_too_large und too_large dürfen gleich lauten
    })
    it(`${lng}: jeder Anfrage-Fehlercode hat einen Text, Unbekanntes bleibt null`, () => {
      for (const code of REQUEST_ERRORS) expect(requestErrorText(code, t), code).toMatch(/\S/)
      for (const code of REQUEST_ERRORS) expect(requestErrorText(code, t), code).not.toMatch(/abo\.req/)
      expect(requestErrorText("irgendwas", t)).toBeNull()
      expect(requestErrorText(undefined, t)).toBeNull()
    })
    it(`${lng}: http_NNN und partial_errors:N tragen die Zahl`, () => {
      expect(fetchErrorText("http_404", t)).toContain("404")
      expect(fetchErrorText("http_503", t)).toContain("503")
      expect(fetchErrorText("partial_errors:3", t)).toContain("3")
    })
  }
  it("de und en haben dieselben Schlüssel im Abschnitt abo", () => {
    const keys = (o: unknown, pre = ""): string[] => Object.entries(o as Record<string, unknown>)
      .flatMap(([k, v]) => (typeof v === "object" && v !== null ? keys(v, `${pre}${k}.`) : [`${pre}${k}`])).sort()
    expect(keys(texts.en.abo)).toEqual(keys(texts.de.abo))
    expect(keys(texts.en.tile)).toEqual(keys(texts.de.tile))
    expect(keys(texts.en)).toEqual(keys(texts.de))
  })
  it("jeder Code aus den Listen hat einen Eintrag in den Texten (kein toter Schlüssel, kein fehlender)", () => {
    for (const code of FETCH_ERRORS) expect(Object.keys(texts.de.abo.err), code).toContain(code)
    for (const code of REQUEST_ERRORS) expect(Object.keys(texts.de.abo.req), code).toContain(code)
    const extra = Object.keys(texts.de.abo.err).filter((k) => !["unknown", "http", "partial"].includes(k) && !(FETCH_ERRORS as readonly string[]).includes(k))
    expect(extra).toEqual([])
  })
})

describe("Adresse und Stand", () => {
  it("zeigt nur den Rechnernamen, nie Pfad oder Schlüssel", () => {
    expect(hostOf(SECRET)).toBe("calendar.google.com")
    expect(hostOf(null)).toBe("")
    expect(hostOf("kaputt")).toBe("")
  })
  it("Stand in der Zeitzone der Familie, leer ohne Abruf", () => {
    expect(fetchStamp("2026-12-07T09:30:00Z", "de", "Europe/Berlin")).toContain("10:30")
    expect(fetchStamp("2026-07-07T09:30:00Z", "de", "Europe/Berlin")).toContain("11:30")      // Sommerzeit
    expect(fetchStamp(null, "de")).toBeNull()
    expect(fetchStamp("kein Datum", "de")).toBeNull()
  })
})

describe("Einrichtung: Abos", () => {
  const section = (subs: CalendarInfo[], lng: "de" | "en" = "de") =>
    html(<SubscriptionSection subscriptions={subs} calendarCount={2} timeZone="Europe/Berlin" onChanged={noop} onRemove={noop} />, lng)
  it("Formular mit Adressfeld und Warnung zur geheimen Adresse, deutsch und englisch", () => {
    const o = section([])
    expect(o).toContain("Kalender abonnieren")
    expect(o).toContain("geheime Adresse im iCal-Format")
    expect(o).toContain("Geheimnis")
    expect(o).toContain('type="url"')
    expect(o).toMatch(/autoComplete="off"/i)                      // kein Browser-Vorschlag für die geheime Adresse
    expect(section([], "en")).toContain("Subscribe to a calendar")
  })
  it("Liste: Name, Rechnername, Stand, „Jetzt abholen“ – die Adresse selbst steht nirgends", () => {
    const o = section([abo()])
    expect(o).toContain("Schulferien")
    expect(o).toContain("calendar.google.com")
    expect(o).toContain("Stand: ")
    expect(o).toContain("10:30")
    expect(o).toContain("Jetzt abholen")
    expect(o).not.toContain("GEHEIM123")
    expect(o).not.toContain("private-")
    expect(o).not.toContain("href=")
    expect(o).not.toContain(SECRET)
  })
  it("Fehler am Abo sichtbar, Teilfehler als Hinweis, noch nie abgeholt", () => {
    expect(section([abo({ last_error: "http_404" })])).toContain("Fehler 404")
    expect(section([abo({ last_error: "timeout" })])).toContain("zu langsam")
    const partial = section([abo({ last_error: "partial_errors:2" })])
    expect(partial).toContain("2 Termine konnten nicht gelesen werden")
    expect(partial).toContain("text-amber-200")
    expect(section([abo({ last_fetch: null, last_error: null })])).toContain("Noch nicht abgeholt")
    expect(section([abo({ last_error: "ics_invalid" })], "en")).toContain("no calendar at this address")
  })
  it("Abo ohne Adresse (Nicht-Admin würde sie ohnehin nie bekommen) rendert ohne Rechnername", () => {
    const o = section([abo({ url: null })])
    expect(o).toContain("Schulferien")
    expect(o).not.toContain("calendar.google.com")
  })
})

describe("Seitenleiste und Termin", () => {
  it("Abo-Kalender trägt ein Symbol, lokale nicht", () => {
    const o = html(<Sidebar calendars={[local, abo({ url: null })]} persons={[]} hidden={[]} personIds={[]} isAdmin={false}
      onToggleCalendar={noop} onPersons={noop} onSetup={noop} />)
    expect(o).toContain("lucide-rss")
    expect((o.match(/lucide-rss/g) ?? []).length).toBe(1)
    expect(o).toContain('<span class="sr-only">Abonnierter Kalender, nur lesend</span>')     // Text statt aria-label am SVG
  })
  const dialog = (readOnly: boolean, fromSubscription: boolean, lng: "de" | "en" = "de") =>
    html(<EventDialog form={blankForm("2026-12-07", { calendarId: 2 })} onForm={noop} isNew={false} readOnly={readOnly} fromSubscription={fromSubscription}
      calendars={[abo({ url: null })]} persons={[]} busy={false} error={null} onSave={noop} onDelete={noop} onClose={noop} />, lng)
  it("Abo-Termin: Hinweis „Kommt aus einem Abo“, keine Knöpfe zum Speichern oder Löschen, Felder gesperrt", () => {
    const o = dialog(true, true)
    expect(o).toContain("Kommt aus einem Abo")
    expect(o).not.toContain("Speichern")
    expect(o).not.toContain("Löschen")
    expect(o).toContain("Schließen")
    expect(o).toMatch(/<input[^>]*disabled/)
    expect(dialog(true, true, "en")).toContain("comes from a subscription")
  })
  it("Gegenprobe: ein normaler Termin hat Speichern und Löschen und nicht den Abo-Hinweis", () => {
    const o = dialog(false, false)
    expect(o).toContain("Speichern")
    expect(o).toContain("Löschen")
    expect(o).not.toContain("Kommt aus einem Abo")
  })
  it("fremder Termin (nicht Ersteller) zeigt den alten Hinweis, nicht den Abo-Hinweis", () => {
    const o = dialog(true, false)
    expect(o).toContain("Nur wer den Termin angelegt hat")
    expect(o).not.toContain("Kommt aus einem Abo")
  })
})

describe("Nur Abo-Kalender", () => {
  it("ohne eigenen Kalender gibt es keinen Ort für neue Termine (Review 5b22886e)", () => {
    expect(hasLocalCalendar([{ kind: "subscription" }])).toBe(false)
    expect(hasLocalCalendar([])).toBe(false)
    expect(hasLocalCalendar([{ kind: "subscription" }, { kind: "local" }])).toBe(true)
  })
  it("Hinweistexte de/en vorhanden", () => {
    for (const k of ["noLocalCalendar", "noLocalCalendarAdmin"] as const) {
      expect(texts.de[k].length).toBeGreaterThan(20)
      expect(texts.en[k].length).toBeGreaterThan(20)
    }
  })
})

describe("Hinweis für Mitglieder ohne Kalender", () => {
  it("verknüpft, aber kein Kalender: nicht „gehörst nicht zur Familie“ (Review 40bf1c16)", async () => {
    const { memberNoticeKeys } = await import("./notices")
    const t = (k: string) => (texts.de as unknown as Record<string, string>)[k] ?? k
    const linked = memberNoticeKeys(t)
    expect(linked.title).toBe(texts.de.setupFirstTitle)
    expect(linked.hint).toContain("schon zur Familie")
    expect(linked.title).not.toBe(texts.de.notLinkedTitle)       // Gegenprobe: nie der „nicht verknüpft“-Text
    expect(linked.hint).not.toBe(texts.de.notLinkedHint)
    expect(texts.en.noCalendarMemberHint.length).toBeGreaterThan(20)
  })
})
