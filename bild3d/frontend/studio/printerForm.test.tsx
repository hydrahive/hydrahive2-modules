// P1: Maske „Drucker anlegen“ im Reiter Drucker – Felder, Passwortfeld, Pflichtfelder, Code nur hin (nie zurück).
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
vi.mock("@/features/cockpit/CockpitButton", () => ({
  CockpitButton: (p: { children: unknown; disabled?: boolean; type?: string }) =>
    <button type={p.type as "button"} disabled={p.disabled}>{p.children as string}</button>,
}))
vi.mock("../api", () => ({ bild3dApi: {}, printerCameraUrl: () => "" }))
vi.mock("../errors", () => ({ errText: (e: unknown) => String(e) }))

import { missingPrinterFields, PrinterAddForm } from "./PrinterAddForm"
import { PrinterTab } from "./PrinterTab"

describe("Drucker anlegen (P1)", () => {
  it("ohne Drucker steht die Maske offen da: Name, IP, Seriennummer, Zugangscode als Passwortfeld", () => {
    const html = renderToStaticMarkup(<PrinterTab printers={[]} onChanged={() => {}} />)
    for (const k of ["studio.printer_f_name", "studio.printer_f_host", "studio.printer_f_serial", "studio.printer_f_code",
      "studio.printer_save"]) expect(html).toContain(k)
    expect(html).toContain("data-printer-form")
    expect(html.match(/type="password"/g)?.length).toBe(1)
    const pw = html.match(/<input[^>]*type="password"[^>]*>/)?.[0] ?? ""   // React 19 ordnet Attribute selbst
    expect(pw).toContain('name="bild3d-access-code"')
    expect(pw).toMatch(/autoComplete="new-password"/i)
    expect(html).toMatch(/type="submit" disabled=""/)          // leer → Speichern gesperrt
  })
  it("mit Drucker nur der Knopf „Drucker anlegen“, keine offene Maske", () => {
    const html = renderToStaticMarkup(<PrinterTab onChanged={() => {}} printers={[{
      id: "d1", name: "H3C", host: "192.168.1.50", serial: "ABC", model: "", created_at: 1, last_seen_at: null,
      has_access_code: true,
    }]} />)
    expect(html).toContain("studio.printer_add")
    expect(html).not.toContain("data-printer-form")
    expect(html).not.toContain('type="password"')
  })
  it("Pflichtfelder: alle vier, Leerzeichen zählen nicht", () => {
    expect(missingPrinterFields({ name: "", host: "", serial: "", access_code: "" })).toEqual(["name", "host", "serial", "access_code"])
    expect(missingPrinterFields({ name: "H3C", host: " ", serial: "SN", access_code: "12345678" })).toEqual(["host"])
    expect(missingPrinterFields({ name: "H3C", host: "192.168.178.204", serial: "SN", access_code: "12345678" })).toEqual([])
  })
  it("Code geht nur hin: Formular leert ihn immer, Antworttyp kennt kein access_code", () => {
    const dir = new URL(".", import.meta.url).pathname
    const form = readFileSync(dir + "PrinterAddForm.tsx", "utf8")
    expect(form).toMatch(/setF\(EMPTY\)/)                                  // Erfolg: alles leer
    expect(form).toMatch(/access_code: ""\s*\}\)\)\s*\n\s*setErr/)          // Fehler: Code leer, Rest bleibt
    const types = readFileSync(dir + "types.ts", "utf8")
    const printer = types.slice(types.indexOf("export interface Printer {"))
    expect(printer.slice(0, printer.indexOf("}"))).not.toMatch(/\baccess_code\b/)   // has_access_code ist erlaubt
    const api = readFileSync(dir + "../api.ts", "utf8")
    expect(api).toContain("printerCreate: (body: PrinterCreate): Promise<Printer> => api.post<Printer>(`${BASE}/printers`, body)")
  })
  it("eigenständig geöffnet (startOpen) rendert die Maske", () => {
    expect(renderToStaticMarkup(<PrinterAddForm onAdded={() => {}} startOpen />)).toContain("studio.printer_f_code_hint")
  })
})
