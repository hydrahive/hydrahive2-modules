// 3D-Werkstatt: Auftragsliste – Leer-Zustand, Zustände, Fehlertext, Knöpfe, Angaben.
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k}:${JSON.stringify(o)}` : k) }),
}))
import { JobList } from "./JobList"
import { canView, fmtBytes, fmtCount, hasActive, imageName, percent } from "./jobView"
import type { Job } from "./types"

const job = (over: Partial<Job> = {}): Job => ({
  id: "j1", state: "done", state_text: "fertig", progress: 1, image: "bilder/roboter.png", name: "roboter",
  created_at: 1, finished_at: 2, has_model: true, active: false, info: { triangles_out: 19893, bytes_out: 251900, textured: true }, ...over,
})
const render = (jobs: Job[], selectedId: string | null = null) =>
  renderToStaticMarkup(
    <JobList jobs={jobs} selectedId={selectedId} onView={() => {}} onCancel={() => {}} downloadHref={(j) => `/dl/${j.id}`} />,
  ).replace(/&quot;/g, '"')

describe("3D-Werkstatt: Auftragsliste", () => {
  it("Leer-Zustand mit Hinweis, dass ein Agent die Aufträge startet", () => {
    const out = render([])
    expect(out).toContain('data-testid="bild3d-empty"')
    expect(out).toContain("empty_hint")
    expect(out).not.toContain("<li")
  })
  it("fertiger Auftrag: Bildname ohne Ordner, Zustand, Ansehen und Herunterladen", () => {
    const out = render([job()])
    expect(out).toContain("roboter.png")
    expect(out).not.toContain(">bilder/roboter.png<")
    expect(out).toContain('data-state="done"')
    expect(out).toContain("state_done")
    expect(out).toContain(">view<")
    expect(out).toContain('href="/dl/j1"')
    expect(out).toContain("download")
  })
  it("Angaben aus result_json: Dreiecke, Größe, Farbe", () => {
    const out = render([job()])
    expect(out).toContain("19.893")
    expect(out).toContain("246 KB")
    expect(out).toContain("color_yes")
  })
  it("grau, wenn das Modell keine Textur hat", () => {
    expect(render([job({ info: { triangles_out: 10, bytes_out: 100, textured: false } })])).toContain("color_no")
  })
  it("laufender Auftrag: Fortschrittsbalken und Abbrechen, kein Ansehen", () => {
    const out = render([job({ state: "running", active: true, has_model: false, progress: 0.4, info: undefined })])
    expect(out).toContain('role="progressbar"')
    expect(out).toContain('aria-valuenow="40"')
    expect(out).toContain(">cancel<")
    expect(out).not.toContain(">view<")
    expect(out).not.toContain("<a ")
  })
  it("fehlgeschlagener Auftrag: Fehlertext und Code, kein Ansehen, kein Abbrechen", () => {
    const out = render([job({ state: "failed", has_model: false, info: undefined, error: { code: "bild3d_no_backend", text: "Kein Backend" } })])
    expect(out).toContain("data-error")
    expect(out).toContain("Kein Backend (bild3d_no_backend)")
    expect(out).not.toContain(">view<")
    expect(out).not.toContain(">cancel<")
  })
  it("fehlgeschlagen ohne Text: allgemeiner Satz", () => {
    expect(render([job({ state: "failed", has_model: false, info: undefined })])).toContain("error_unknown")
  })
  it("abgebrochen und wartend haben ihre Zustandswörter", () => {
    const out = render([job({ id: "a", state: "cancelled", has_model: false, info: undefined }), job({ id: "b", state: "queued", active: true, has_model: false, progress: 0, info: undefined })])
    expect(out).toContain("state_cancelled")
    expect(out).toContain("state_queued")
  })
  it("fertig, aber ohne Modell-Datei: kein Ansehen", () => {
    expect(render([job({ has_model: false })])).not.toContain(">view<")
  })
  it("gewählter Auftrag ist hervorgehoben", () => {
    expect(render([job()], "j1")).toContain("border-sky-400/60")
    expect(render([job()], null)).not.toContain("border-sky-400/60")
  })
  it("mehrere Aufträge: je ein Eintrag", () => {
    expect(render([job({ id: "a" }), job({ id: "b" })]).match(/<li /g)).toHaveLength(2)
  })
})

describe("jobView", () => {
  it("fmtBytes", () => {
    expect(fmtBytes(512)).toBe("512 B")
    expect(fmtBytes(251900)).toBe("246 KB")
    expect(fmtBytes(7340752)).toBe("7.0 MB")
    expect(fmtBytes(undefined)).toBe("–")
    expect(fmtBytes(-1)).toBe("–")
  })
  it("fmtCount", () => {
    expect(fmtCount(19893)).toBe("19.893")
    expect(fmtCount(undefined)).toBe("–")
  })
  it("percent liegt zwischen 0 und 100", () => {
    expect([percent(0.456), percent(2), percent(-1), percent(Number.NaN)]).toEqual([46, 100, 0, 0])
  })
  it("imageName", () => {
    expect(imageName("a/b/c.png")).toBe("c.png")
    expect(imageName("c.png")).toBe("c.png")
  })
  it("canView und hasActive", () => {
    expect(canView(job())).toBe(true)
    expect(canView(job({ has_model: false }))).toBe(false)
    expect(canView(job({ state: "running" }))).toBe(false)
    expect(hasActive([job(), job({ active: true })])).toBe(true)
    expect(hasActive([job()])).toBe(false)
  })
})
