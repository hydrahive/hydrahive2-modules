// Import/Export in der Oberfläche: Export nur über fetch mit Kopfzeilen (kein Token in der Adresse), Import über den Kern-Client.
import { createInstance } from "i18next"
import { renderToStaticMarkup } from "react-dom/server"
import { I18nextProvider, initReactI18next } from "react-i18next"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const vault = vi.hoisted(() => ({ token: null as string | null, setToken: vi.fn(), requestUnlock: vi.fn() }))
vi.mock("@/features/vault/vaultStore", () => ({
  useVaultStore: { getState: () => vault },
  VAULT_401_CODES: new Set(["vault_pin_wrong"]),
}))

import { useAuthStore } from "@/features/auth/useAuthStore"
import { Sidebar } from "./Sidebar"
import { IMPORT_ERROR_REASONS, IMPORT_WARNINGS, MAX_ICS_BYTES, downloadCalendar, exportFileName, exportPath, fetchIcs, importCalendarFile, importMessage } from "./transfer"
import { texts } from "./texts"
import type { CalendarInfo, ImportResult } from "./types"

function i18nFor(lng: "de" | "en") {
  const i = createInstance()
  void i.use(initReactI18next).init({ lng, fallbackLng: false, resources: { de: { familie: texts.de }, en: { familie: texts.en } },
    ns: ["familie"], defaultNS: "familie", interpolation: { escapeValue: false }, initAsync: false })
  return i
}
const html = (node: React.ReactNode, lng: "de" | "en" = "de") => renderToStaticMarkup(<I18nextProvider i18n={i18nFor(lng)}>{node}</I18nextProvider>)
const tOf = (lng: "de" | "en") => i18nFor(lng).getFixedT(lng, "familie") as unknown as (k: string, o?: Record<string, unknown>) => string
const noop = () => {}

const local: CalendarInfo = { id: 1, name: "Familie", color: "#69d7ff", sichtbar: true, kind: "local", url: null, last_fetch: null, last_error: null }
const abo: CalendarInfo = { id: 2, name: "Ferien", color: "#facc15", sichtbar: true, kind: "subscription", url: null, last_fetch: null, last_error: null }

describe("Export per fetch + Blob, ohne Token in der Adresse", () => {
  const calls: { url: string; init: RequestInit }[] = []
  beforeEach(() => {
    calls.length = 0
    useAuthStore.setState({ token: "LOGIN-TOKEN-123" } as never)
    vault.token = "VAULT-TOKEN-456"
    vault.setToken.mockClear(); vault.requestUnlock.mockClear()
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", { status: 200, headers: { "Content-Type": "text/calendar", "X-HH-Vault-Refresh": "VAULT-NEU" } })
    }))
  })
  afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ token: null } as never) })

  it("die Adresse enthält nur den Pfad und die Kalender-Nummer", () => {
    expect(exportPath(null)).toBe("/api/modules/familie/export.ics")
    expect(exportPath(7)).toBe("/api/modules/familie/export.ics?calendar_id=7")
  })
  it("Anmeldung und Tresor-Token gehen als Kopfzeilen mit, nie in der Adresse", async () => {
    const blob = await fetchIcs(7)
    expect(await blob.text()).toContain("BEGIN:VCALENDAR")
    expect(calls).toHaveLength(1)
    const { url, init } = calls[0]
    expect(url).not.toMatch(/token|TOKEN|Bearer|VAULT|vault/)
    expect(url).toBe("/api/modules/familie/export.ics?calendar_id=7")
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe("Bearer LOGIN-TOKEN-123")
    expect(headers["X-HH-Vault"]).toBe("VAULT-TOKEN-456")
    expect(init.referrerPolicy).toBe("no-referrer")
    expect(init.cache).toBe("no-store")
    expect(vault.setToken).toHaveBeenCalledWith("VAULT-NEU")             // gleitende Sperre wird verlängert
  })
  it("ohne Anmeldung keine Kopfzeilen, trotzdem keine Adresse mit Token", async () => {
    useAuthStore.setState({ token: null } as never); vault.token = null
    await fetchIcs(null)
    expect(calls[0].init.headers).toEqual({})
    expect(calls[0].url).toBe("/api/modules/familie/export.ics")
  })
  it("423 vault_locked öffnet den Entsperr-Dialog und wirft den Code", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: { code: "vault_locked", params: { pin_set: true } } }), { status: 423 })))
    await expect(fetchIcs(1)).rejects.toMatchObject({ status: 423, code: "vault_locked" })
    expect(vault.requestUnlock).toHaveBeenCalledWith(true)
  })
  it("Fehler des Servers tragen den Code (z. B. nicht verknüpft)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: { code: "nicht_verknuepft" } }), { status: 403 })))
    await expect(fetchIcs(1)).rejects.toMatchObject({ status: 403, code: "nicht_verknuepft" })
  })
  it("Speichern: Blob-Adresse nur lokal, Dateiname familie.ics bzw. nach Kalender; Datei enthält das Token nicht", async () => {
    const created: string[] = []
    const link = { href: "", download: "", rel: "", click: vi.fn() }
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { created.push(b.type); return "blob:lokal/abc" }, revokeObjectURL: vi.fn() }))
    vi.stubGlobal("document", { createElement: () => link })
    await downloadCalendar(3, "Ärzte & Co.")
    expect(link.href).toBe("blob:lokal/abc")
    expect(link.download).toBe("Arzte-Co.ics")
    expect(link.href).not.toContain("TOKEN")
    expect(link.click).toHaveBeenCalledOnce()
    await downloadCalendar(null, null)
    expect(link.download).toBe("familie.ics")
  })
  it("Dateiname ist immer harmlos", () => {
    expect(exportFileName("../../etc/passwd")).toBe("etc-passwd.ics")
    // Review 5b22886e: die Meldung nennt die echte Datei
    expect(tOf("de")("transfer.exported", { file: exportFileName("Arzt") })).toContain("Arzt.ics")
    expect(tOf("en")("transfer.exported", { file: exportFileName(null) })).toContain("familie.ics")
    expect(exportFileName("日本語")).toBe("familie.ics")
    expect(exportFileName("a".repeat(200)).length).toBeLessThanOrEqual(64)
  })
})

describe("Import", () => {
  afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ token: null } as never) })

  it("zu große Datei wird nicht hochgeladen", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const big = { size: MAX_ICS_BYTES + 1 } as File
    await expect(importCalendarFile(1, big)).rejects.toMatchObject({ code: "ics_too_large" })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it("Datei geht als multipart mit Feld „file“ an den Import des Kalenders, ohne Content-Type von Hand", async () => {
    useAuthStore.setState({ token: "T" } as never)
    const seen: { url: string; init: RequestInit }[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return new Response(JSON.stringify({ neu: 2, aktualisiert: 1, uebersprungen: 0, fehler: [], fehler_anzahl: 0, warnungen: [] }), { status: 200 })
    }))
    const file = new File(["BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"], "x.ics", { type: "text/calendar" })
    const r = await importCalendarFile(5, file)
    expect(r.neu).toBe(2)
    expect(seen[0].url).toBe("/api/modules/familie/calendars/5/import")
    expect((seen[0].init.body as FormData).get("file")).toBeInstanceOf(File)
    expect((seen[0].init.headers as Record<string, string>)["Content-Type"]).toBeUndefined()    // der Browser setzt die Grenze selbst
    expect(seen[0].url).not.toContain("T")
  })
  const result = (over: Partial<ImportResult> = {}): ImportResult => ({ neu: 3, aktualisiert: 2, uebersprungen: 1, fehler: [], fehler_anzahl: 0, warnungen: [], ...over })
  for (const lng of ["de", "en"] as const) {
    it(`${lng}: Meldung mit Zahlen, Teilfehlern und Klartext-Warnungen`, () => {
      const t = tOf(lng)
      const plain = importMessage(result(), t)
      expect(plain).toContain("3")
      expect(plain).toContain("2")
      expect(plain).toContain("1")
      expect(plain).not.toMatch(/transfer\./)
      const bad = importMessage(result({ fehler_anzahl: 4 }), t)
      expect(bad).toContain("4")
      for (const w of IMPORT_WARNINGS) {
        const m = importMessage(result({ warnungen: [w] }), t)
        expect(m, w).not.toMatch(/transfer\.warn/)
        expect(m, w).not.toContain(w)                                  // nie der rohe Code
        expect(m.length, w).toBeGreaterThan(plain.length + 10)
      }
      expect(importMessage(result({ warnungen: ["erfunden"] }), t)).not.toContain("erfunden")
      // Review 5b22886e: unlesbare stecken schon in „übersprungen“ – nicht doppelt zählen
      // Backend #496: Re-Import einer Serie meldet verworfene Einzeltermine
      expect(importMessage(result({ exceptions_dropped: 2 }), t)).toMatch(lng === "de" ? /2 verschobene/ : /2 moved/)
      expect(importMessage(result(), t)).not.toMatch(/verschobene|moved/)
      const mixed = importMessage(result({ uebersprungen: 4, fehler_anzahl: 4 }), t)
      expect(mixed).toMatch(lng === "de" ? /0 übersprungen/ : /0 skipped/)
      expect(mixed).toContain("4")
    })
  }
  it("unlesbare Termine: die ersten 3 mit Klartext-Grund, nie roh; ohne Liste nur die Zahl", () => {
    const t = tOf("de")
    const lines = ["Termin 2: datum_ungueltig", "Termin 5: uid_fehlt", "Termin 6: ungueltig", "Termin 9: dtstart_fehlt"]
    const m = importMessage(result({ fehler_anzahl: 4, uebersprungen: 4, fehler: lines }), t)
    expect(m).toContain("Termin 2 (Datum ungültig)")
    expect(m).toContain("Termin 5 (Kennung fehlt)")
    expect(m).toContain("Termin 6 (nicht lesbar)")
    expect(m).not.toContain("Termin 9")                                // nur die ersten drei
    expect(m).toContain("…")                                           // und der Hinweis, dass es mehr gibt
    expect(m).not.toMatch(/datum_ungueltig|uid_fehlt|transfer\./)
    // Gegenprobe: ohne `fehler` bleibt es bei der Zahl; unbekanntes Format wird nicht angezeigt
    expect(importMessage(result({ fehler_anzahl: 4, fehler: [] }), t)).not.toContain("Zum Beispiel")
    expect(importMessage(result({ fehler_anzahl: 1, fehler: ["<script>alert(1)</script>"] }), t)).not.toContain("script")
    expect(importMessage(result({ fehler_anzahl: 1, fehler: ["Termin 3: etwas_neues"] }), t)).toContain("Termin 3 (nicht lesbar)")
    expect(importMessage(result({ fehler_anzahl: 0, fehler: lines }), t)).not.toContain("Termin 2")
  })
  it("jeder Fehlergrund des Servers hat einen Text in de und en", () => {
    for (const r of IMPORT_ERROR_REASONS) {
      expect(Object.keys(texts.de.transfer.errReason), r).toContain(r)
      expect(Object.keys(texts.en.transfer.errReason), r).toContain(r)
    }
  })
  it("jeder Warncode des Servers hat einen Text in de und en", () => {
    for (const w of IMPORT_WARNINGS) {
      expect(Object.keys(texts.de.transfer.warn), w).toContain(w)
      expect(Object.keys(texts.en.transfer.warn), w).toContain(w)
    }
  })
})

describe("Seitenleiste: Exportieren und Importieren", () => {
  const side = (over: Partial<React.ComponentProps<typeof Sidebar>> = {}, lng: "de" | "en" = "de") => html(
    <Sidebar calendars={[local, abo]} persons={[]} hidden={[]} personIds={[]} isAdmin={false} onToggleCalendar={noop} onPersons={noop} onSetup={noop}
      onExport={noop} onImport={noop} {...over} />, lng)
  it("lokaler Kalender: Export- und Import-Knopf; Abo: keiner von beiden; ein Knopf für alle", () => {
    const o = side()
    expect(o).toContain("„Familie“ als Datei (.ics) laden")
    expect(o).toContain("Datei (.ics) in „Familie“ einlesen")
    expect(o).not.toContain("„Ferien“ als Datei")
    expect(o).not.toContain("in „Ferien“ einlesen")
    expect(o).toContain("Alle Kalender als .ics laden")
    expect(o).toContain('accept=".ics,text/calendar"')
  })
  it("englisch", () => {
    expect(side({}, "en")).toContain("Download “Familie” as a file (.ics)")
    expect(side({}, "en")).toContain("Download all calendars as .ics")
  })
  it("ohne Funktionen (z. B. alte Aufrufer) keine Knöpfe", () => {
    const o = side({ onExport: undefined, onImport: undefined })
    expect(o).not.toContain(".ics")
  })
  it("während der Übertragung sind die Knöpfe gesperrt", () => {
    expect(side({ transferBusy: true })).toMatch(/<button[^>]*disabled=""[^>]*aria-label="„Familie“ als Datei/)
  })
  it("kein Link mit Adresse: Export ist ein Knopf, kein <a href>", () => {
    expect(side()).not.toContain("<a ")
    expect(side()).not.toContain("export.ics")
  })
})
