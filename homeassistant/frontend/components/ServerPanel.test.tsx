import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? k }),
}))

const state: { value: Record<string, unknown> } = { value: {} }
vi.mock("../useServer", () => ({ useServer: () => state.value }))
vi.mock("../api", () => ({ serverApi: { credentials: vi.fn() } }))

import { ServerPanel } from "./ServerPanel"

/** Das <button>-Element, dessen Text `label` enthaelt (statisches HTML, Knoepfe nicht verschachtelt). */
function buttonOf(html: string, label: string): string {
  const b = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]).find((x) => x.includes(label))
  if (!b) throw new Error(`kein Knopf "${label}"`)
  return b
}
const isDisabled = (btn: string) => /^<button\b[^>]*\sdisabled=""/.test(btn)

const base = {
  server: null, preflight: null, loading: false, error: null, acting: false, running: false,
  check: vi.fn(), setup: vi.fn(), power: vi.fn(), activate: vi.fn(), remove: vi.fn(), reload: vi.fn(),
}
const ready = {
  status: "ready", progress: 100, vm_id: "v1", ip: "192.168.178.50", url: "http://192.168.178.50", haos_version: "18.4",
  ha_version: "2026.12.2", error_code: null, error_params: null, want_running: 1,
  has_token: true, has_password: true, detail: { activated: true },
}

beforeEach(() => { state.value = { ...base } })

describe("ServerPanel", () => {
  it("ohne Server: Einrichten-Knopf und Hinweis, keine Verwaltung", () => {
    const html = renderToStaticMarkup(<ServerPanel />)
    expect(html).toContain("ha-server-empty")
    expect(html).toContain("server.setup_btn")
    expect(html).not.toContain("server.remove_btn")
  })

  it("Voraussetzungen: fehlgeschlagene Pruefung zeigt Hinweis und sperrt Einrichten", () => {
    state.value = { ...base, preflight: { ok: false, checks: [
      { id: "kvm", ok: false, required: true, detail: "/dev/kvm fehlt", hint: "KVM aktivieren" },
      { id: "qemu", ok: true, required: true, detail: "/usr/bin/qemu", hint: "" },
    ] } }
    const html = renderToStaticMarkup(<ServerPanel />)
    expect(html).toContain("KVM aktivieren")
    expect(isDisabled(buttonOf(html, "server.setup_btn"))).toBe(true)
  })

  it("Voraussetzungen ok: Einrichten ist aktiv", () => {
    state.value = { ...base, preflight: { ok: true, checks: [{ id: "kvm", ok: true, required: true, detail: "ok", hint: "" }] } }
    const html = renderToStaticMarkup(<ServerPanel />)
    expect(isDisabled(buttonOf(html, "server.setup_btn"))).toBe(false)
  })

  it("Einrichtung laeuft: Schritte mit Fortschritt, kein Einrichten-Knopf", () => {
    state.value = { ...base, running: true, server: { ...ready, status: "downloading", progress: 42 } }
    const html = renderToStaticMarkup(<ServerPanel />)
    expect(html).toContain("ha-server-running")
    expect(html).toContain("42%")
    expect(html).toContain("server.step.onboarding")
    expect(html).not.toContain("server.setup_btn")
  })

  it("Fehler: Klartext zum Fehlercode, Erneut versuchen und Zuruecksetzen", () => {
    state.value = { ...base, server: { ...ready, status: "error", error_code: "ha_ip_not_found", detail: { activate: true } } }
    const html = renderToStaticMarkup(<ServerPanel />)
    expect(html).toContain("ha-server-error")
    expect(html).toContain("ha_ip_not_found")
    expect(html).toContain("server.retry_btn")
    expect(html).toContain("server.reset_btn")
  })

  it("Fertig: Adresse, Version, Steuerung — und niemals Passwort oder Token", () => {
    state.value = { ...base, server: ready }
    const html = renderToStaticMarkup(<ServerPanel />)
    expect(html).toContain("http://192.168.178.50")
    expect(html).toContain("2026.12.2")
    expect(html).toContain("server.stop_btn")
    expect(html).toContain("server.creds_btn")
    expect(html).not.toContain("ha-creds")
  })

  it("Gestoppt: Starten statt Stoppen, Neustart gesperrt", () => {
    state.value = { ...base, server: { ...ready, want_running: 0 } }
    const html = renderToStaticMarkup(<ServerPanel />)
    expect(html).toContain("server.start_btn")
    expect(html).not.toContain("server.stop_btn")
    expect(isDisabled(buttonOf(html, "server.restart_btn"))).toBe(true)
  })

  it("Nicht verbunden: Knopf zum Verbinden", () => {
    state.value = { ...base, server: { ...ready, detail: { activated: false } } }
    expect(renderToStaticMarkup(<ServerPanel />)).toContain("server.use_btn")
  })
})
