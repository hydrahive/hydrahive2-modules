// Kleinkram-Paket Frontend: Zugänglichkeit (Namen der Knöpfe), Farbnamen, Klartext-Fehler – statisch gerendert wie render.test.tsx.
import { createInstance } from "i18next"
import { renderToStaticMarkup } from "react-dom/server"
import { I18nextProvider, initReactI18next } from "react-i18next"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/features/vault/vaultStore", () => ({ useVaultStore: { getState: () => ({ token: null, setToken: () => {}, requestUnlock: () => {} }) } }))

import { requestErrorText } from "./abo"
import { COLOR_KEYS, colorLabel } from "./colors"
import { PALETTE } from "./EventDialog"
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
const aboCal: CalendarInfo = { id: 2, name: "Schulferien", color: "#facc15", sichtbar: true, kind: "subscription", url: "https://x.example/a.ics", last_fetch: null, last_error: null }

describe("Farbknöpfe haben Farbnamen statt Hex", () => {
  it("jede Farbe der Palette hat einen Namen in de und en", () => {
    for (const lng of ["de", "en"] as const) {
      const t = i18nFor(lng).getFixedT(lng, "familie") as unknown as (k: string) => string
      const names = PALETTE.map((c) => colorLabel(c, t))
      for (const [i, n] of names.entries()) { expect(n, PALETTE[i]).not.toMatch(/^#|colorName/) }
      expect(new Set(names).size).toBe(PALETTE.length)                  // keine zwei Farben mit demselben Namen
    }
    expect(Object.keys(COLOR_KEYS).sort()).toEqual([...PALETTE].sort())
  })
  it("Termin-Dialog: „Rot“/„Blau“-Namen, kein Hex im aria-label; englisch „Red“", () => {
    const dlg = (lng: "de" | "en") => html(<EventDialog form={blankForm("2026-12-07", { calendarId: 1 })} onForm={noop} isNew={false} readOnly={false} calendars={[]} persons={[]}
      busy={false} error={null} onSave={noop} onClose={noop} />, lng)
    const de = dlg("de")
    expect(de).toContain('aria-label="Rot"')
    expect(de).toContain('aria-label="Hellblau"')
    expect(de).not.toMatch(/aria-label="#[0-9a-f]{6}"/i)
    expect(dlg("en")).toContain('aria-label="Red"')
  })
  it("unbekannte Farbe bleibt beim Hex-Wert", () => {
    expect(colorLabel("#123456", (k) => k)).toBe("#123456")
  })
})

describe("Abo-Knöpfe nennen den Kalender", () => {
  const section = (lng: "de" | "en" = "de") => html(<SubscriptionSection subscriptions={[aboCal]} calendarCount={1} onChanged={noop} onRemove={noop} />, lng)
  it("„Jetzt abholen“ und „Entfernen“ mit Kalendernamen im aria-label", () => {
    const o = section()
    expect(o).toContain('aria-label="„Schulferien“ jetzt abholen"')
    expect(o).toContain('aria-label="„Schulferien“ entfernen"')
    expect(section("en")).toContain("aria-label=\"Fetch now: “Schulferien”\"")
    expect(section("en")).toContain("aria-label=\"Remove “Schulferien”\"")
  })
  it("sichtbarer Text des Abholen-Knopfs bleibt kurz", () => {
    expect(section()).toContain(">Jetzt abholen<")
  })
  it("sichtbarer Text steckt am Stück im Knopfnamen (WCAG 2.5.3, Review d91ca485)", () => {
    for (const lng of ["de", "en"] as const) {
      const o = section(lng)
      const visible = lng === "de" ? "jetzt abholen" : "Fetch now"
      const label = /aria-label="([^"]*)"[^>]*>(?:<svg[\s\S]*?<\/svg>)?(?:Jetzt abholen|Fetch now)</.exec(o)?.[1] ?? ""
      expect(label.toLowerCase(), lng).toContain(visible.toLowerCase())
    }
  })
})

describe("Seitenleiste: Abo-Symbol", () => {
  it("Symbol ist aria-hidden, der Name steht als sr-only-Text", () => {
    const o = html(<Sidebar calendars={[aboCal]} persons={[]} hidden={[]} personIds={[]} isAdmin={false} onToggleCalendar={noop} onPersons={noop} onSetup={noop} />)
    expect(o).toMatch(/<svg[^>]*lucide-rss[^>]*aria-hidden="true"/)
    expect(o).not.toMatch(/<svg[^>]*aria-label=/)
    expect(o).toContain('<span class="sr-only">Abonnierter Kalender, nur lesend</span>')
  })
})

describe("Fehlercodes der Einrichtung als Klartext", () => {
  it("user_not_found und person_not_found haben deutschen und englischen Text", () => {
    for (const lng of ["de", "en"] as const) {
      const t = i18nFor(lng).getFixedT(lng, "familie") as unknown as (k: string) => string
      for (const code of ["user_not_found", "person_not_found"]) {
        const text = requestErrorText(code, t)
        expect(text, `${lng} ${code}`).not.toBeNull()
        expect(text).not.toMatch(/abo\.req|_not_found/)
      }
    }
  })
  it("Gegenprobe: unbekannter Code bleibt null (dann gilt die Meldung des api-clients)", () => {
    expect(requestErrorText("gibt_es_nicht", () => "x")).toBeNull()
  })
})
