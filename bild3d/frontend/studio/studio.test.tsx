// 3D-Studio (G1): Rechenlogik der Szene, Auftragsleiste, Zuordnung, Grenzen, Verlauf und die Leisten-Bausteine.
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k}:${JSON.stringify(o)}` : k) }),
}))
vi.mock("@/features/cockpit/CockpitButton", () => ({
  CockpitButton: (p: { children: unknown; disabled?: boolean }) => <button disabled={p.disabled}>{p.children as string}</button>,
}))
vi.mock("../api", () => ({ bild3dApi: {}, glbUrl: () => "", prepFileUrl: () => "" }))
vi.mock("../errors", () => ({ errText: (e: unknown) => String(e), registerBild3dErrors: () => {} }))

import type { Job } from "../types"
import { JobBar } from "./JobBar"
import { PrepareTab } from "./PrepareTab"
import { PrepReportPanel } from "./PrepReportPanel"
import { PrinterTab } from "./PrinterTab"
import { bedLines, fitsH3C, fmtSize, H3C, modelScale, viewPosition } from "./sceneMath"
import { studioDe, studioEn } from "./i18n"
import {
  fmtMinutes, historyInit, historyPush, historyRedo, historyUndo, invalidPrepFields, PREP_DEFAULTS, prepsForJob,
  queueEntries,
} from "./studioView"
import type { PrepJob } from "./types"

const job = (over: Partial<Job> = {}): Job => ({
  id: "j1", state: "done", state_text: "fertig", progress: 1, image: "bilder/roboter.png", name: "roboter",
  created_at: 10, finished_at: 20, has_model: true, active: false, model_file: "roboter.glb", ...over,
})
const prep = (over: Partial<PrepJob> = {}): PrepJob => ({
  job_id: "p1", state: "done", state_text: "fertig", model: "models/roboter.glb", created_at: 30, started_at: 31,
  finished_at: 40, ...over,
})

describe("Szene: Druckbett und Sichten", () => {
  it("H3C-Bett 330 × 320 mm, Raster alle 10 mm, Rahmen geschlossen", () => {
    const { grid, frame } = bedLines(10)
    expect(H3C).toEqual({ x: 330, z: 320, height: 325 })
    expect(grid.length / 6).toBe(32 + 31)                // innere Linien: 330/10-1 in X, 320/10-1 in Z
    expect(frame.length / 6).toBe(4)
    expect(Math.max(...frame.filter((_, i) => i % 3 === 0))).toBe(165)
    expect(Math.max(...frame.filter((_, i) => i % 3 === 2))).toBe(160)
  })
  it("Sicht 1 schaut von oben, 3 von vorn, Abstand wächst mit dem Radius", () => {
    const top = viewPosition("1", [0, 40, 0], 50)
    expect(top[1]).toBeGreaterThan(40 + 100)
    expect(Math.abs(top[0])).toBeLessThan(1)
    const front = viewPosition("3", [0, 40, 0], 50)
    expect(front[2]).toBeGreaterThan(100)
    expect(front[1]).toBeCloseTo(40)
    const far = viewPosition("3", [0, 40, 0], 100)
    expect(far[2]).toBeGreaterThan(front[2])
  })
  it("Maßstab: GLB in Metern → mm, Zielhöhe skaliert", () => {
    expect(modelScale(1.2, 1000)).toBe(1000)
    expect(modelScale(2, 1, 80)).toBe(40)
    expect(modelScale(0, 1000)).toBe(1000)
  })
  it("passt aufs Bett, auch gedreht; zu hoch passt nicht", () => {
    expect(fitsH3C([300, 100, 300])).toBe(true)
    expect(fitsH3C([319, 100, 329])).toBe(true)         // nur gedreht passt es (329 ≤ 330, 319 ≤ 320)
    expect(fitsH3C([325, 100, 329])).toBe(false)        // 325 > 320 in jeder Lage
    expect(fitsH3C([331, 100, 331])).toBe(false)
    expect(fitsH3C([10, 326, 10])).toBe(false)
    expect(fmtSize([60.81, 79.94, 38.97])).toBe("60,8 × 39 × 79,9 mm")
  })
})

describe("Auftragsleiste und Zuordnung", () => {
  it("laufende zuerst, dann neueste; beide Arten", () => {
    const out = queueEntries([job({ id: "a", created_at: 5 }), job({ id: "b", state: "running", active: true, progress: 0.4, created_at: 1 })],
      [prep({ job_id: "p", created_at: 9 }), prep({ job_id: "q", state: "running", created_at: 2 })])
    expect(out.map((e) => e.id)).toEqual(["q", "b", "p", "a"])
    expect(out.find((e) => e.id === "b")?.progress).toBe(0.4)
    expect(out.find((e) => e.id === "p")?.label).toBe("roboter")
  })
  it("Vorbereitungen gehören über den Dateinamen zum Auftrag, neueste zuerst", () => {
    const list = [prep({ job_id: "alt", created_at: 1 }), prep({ job_id: "neu", created_at: 5 }), prep({ job_id: "x", model: "models/anderes.glb" })]
    expect(prepsForJob(job(), list).map((p) => p.job_id)).toEqual(["neu", "alt"])
    expect(prepsForJob(job({ model_file: undefined }), list)).toEqual([])
    expect(prepsForJob(null, list)).toEqual([])
  })
  it("Leiste zeigt Fortschritt bei laufenden und Abbruch nur dort", () => {
    const html = renderToStaticMarkup(<JobBar entries={queueEntries([job({ state: "running", active: true, progress: 0.25 })], [prep()])} onCancel={() => {}} />)
    expect(html).toContain("25 %")
    expect(html).toContain('data-kind="prepare"')
    expect(html.match(/aria-label="cancel"/g)?.length).toBe(1)
  })
})

describe("Druck vorbereiten", () => {
  it("Grenzen wie im Server", () => {
    expect(invalidPrepFields(PREP_DEFAULTS)).toEqual([])
    expect(invalidPrepFields({ ...PREP_DEFAULTS, height_mm: 400, hollow_mm: -1 })).toEqual(["height_mm", "hollow_mm"])
    expect(invalidPrepFields({ ...PREP_DEFAULTS, voxel_mm: NaN })).toEqual(["voxel_mm"])
  })
  it("ohne Modell Hinweis, mit ungültigem Wert gesperrter Knopf", () => {
    expect(renderToStaticMarkup(<PrepareTab job={null} params={PREP_DEFAULTS} onParams={() => {}} busy={false} onStart={() => {}} message={null} />))
      .toContain("studio.prepare_pick_first")
    const html = renderToStaticMarkup(<PrepareTab job={job()} params={{ ...PREP_DEFAULTS, height_mm: 999 }} onParams={() => {}}
      busy={false} onStart={() => {}} message={null} />)
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain("<button disabled=\"\">studio.prepare_start</button>")
  })
  it("Bericht als Ampel mit Downloads", () => {
    const html = renderToStaticMarkup(<PrepReportPanel showing="after" fileHref={(k) => `/f/${k}`} prep={prep({
      report: { watertight: true, fits_h3c: false, size_mm: [60.8, 39, 81.9], volume_cm3: 71.48, triangles: 192604, base_mm: 2, base_done: true, warnings: ["Achtung"] },
    })} />)
    expect(html).toContain("text-emerald-300\">studio.yes")
    expect(html).toContain("text-rose-300\">studio.no")
    expect(html).toContain("71,5 cm³")
    expect(html).toContain("Achtung")
    expect(html).toContain('href="/f/3mf"')
    expect(renderToStaticMarkup(<PrepReportPanel showing="after" fileHref={() => ""} prep={prep({ state: "failed", error: { code: "bild3d_print_failed", text: "kaputt" } })} />))
      .toContain("kaputt (bild3d_print_failed)")
  })
  it("Rückgängig/Wiederholen", () => {
    let h = historyInit(PREP_DEFAULTS)
    h = historyPush(h, { ...PREP_DEFAULTS, height_mm: 100 })
    h = historyPush(h, { ...PREP_DEFAULTS, height_mm: 120 })
    expect(historyPush(h, h.present)).toBe(h)               // gleicher Wert = kein Eintrag
    h = historyUndo(h)
    expect(h.present.height_mm).toBe(100)
    h = historyRedo(h)
    expect(h.present.height_mm).toBe(120)
    h = historyUndo(historyUndo(h))
    expect(h.present).toEqual(PREP_DEFAULTS)
    expect(historyUndo(h)).toBe(h)
  })
})

describe("Drucker (nur lesen)", () => {
  it("ohne Drucker Hinweis; mit Drucker Status und kein Druckstart", () => {
    expect(renderToStaticMarkup(<PrinterTab printers={[]} onChanged={() => {}} />)).toContain("studio.printer_none")
    const html = renderToStaticMarkup(<PrinterTab onChanged={() => {}} printers={[{
      id: "d1", name: "H3C Werkstatt", host: "192.168.1.50", serial: "ABC", model: "H3C", created_at: 1, last_seen_at: 2,
      has_access_code: false, status: { gcode_state: "RUNNING", nozzle_temper: 220, nozzle_target_temper: 220, mc_percent: 40, mc_remaining_time: 75 },
    }]} />)
    expect(html).toContain("RUNNING")
    expect(html).toContain("40 % · 1 h 15 min")
    expect(html).toContain("studio.printer_no_code")
    expect(html).toContain("studio.printer_no_start")
    expect(html).not.toMatch(/print_start|Druck starten/)
    expect(fmtMinutes(5)).toBe("5 min")
  })
})

describe("Texte", () => {
  it("deutsch und englisch haben dieselben Schlüssel, nichts leer", () => {
    expect(Object.keys(studioEn).sort()).toEqual(Object.keys(studioDe).sort())
    for (const v of [...Object.values(studioDe), ...Object.values(studioEn)]) expect(v.trim()).not.toBe("")
  })
  it("jeder im Studio benutzte Schlüssel studio.* existiert", () => {
    const dir = new URL(".", import.meta.url).pathname
    const files = ["StudioPage.tsx", "StudioScene.tsx", "CreateTab.tsx", "PrepareTab.tsx", "PrepReportPanel.tsx", "PrinterTab.tsx",
      "JobBar.tsx", "ModelProps.tsx", "ModelsTab.tsx"]
    const used = new Set<string>()
    for (const f of files) {
      for (const m of readFileSync(dir + f, "utf8").matchAll(/t\(\s*[`"]studio\.([a-z_0-9]+)(\$\{)?/g)) {
        if (m[2]) {                                          // zusammengesetzt, z. B. `studio.tab_${id}`: Präfix muss Schlüssel haben
          expect(Object.keys(studioDe).some((k) => k.startsWith(m[1])), m[1]).toBe(true)
        } else used.add(m[1])
      }
    }
    expect(used.size).toBeGreaterThan(30)
    for (const k of used) expect(studioDe, k).toHaveProperty(k)
    for (const id of ["models", "create", "prepare", "colors", "edit", "printer"]) expect(studioDe).toHaveProperty(`tab_${id}`)
    for (const v of ["0", "1", "2", "3", "4", "5", "6"]) expect(studioDe).toHaveProperty(`view_${v}`)
    for (const k of ["create", "prepare"]) expect(studioDe).toHaveProperty(`kind_${k}`)
  })
})
