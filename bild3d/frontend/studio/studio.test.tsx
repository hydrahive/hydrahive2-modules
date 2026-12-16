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
import { ImagePicker } from "./ImagePicker"
import { ModelStrip } from "./ModelStrip"
import { PrintBox } from "./PrintBox"
import { SceneStatus } from "./SceneStatus"
import { PrinterTab } from "./PrinterTab"
import { flowShort } from "./PrinterHotends"
import { controlsFor, PrinterControls, StopConfirm } from "./PrinterControls"
import { bedLines, fitsH3C, fmtLength, fmtSize, frameFor, H3C, modelScale, viewPosition, volumeLines } from "./sceneMath"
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
  it("H3C-Bett 330 × 320 mm, Raster 10 mm, jede 5. Linie kräftig (wie Bambu calc_gridlines), Rahmen geschlossen", () => {
    const { minor, major, frame } = bedLines(10, 5)
    expect(H3C).toEqual({ x: 330, z: 320, height: 325 })
    // Linien in X-Richtung fest (x1 === x2) bzw. Z fest; je Linie 6 Zahlen
    const segs = (pts: number[]) => Array.from({ length: pts.length / 6 }, (_, i) => pts.slice(i * 6, i * 6 + 6))
    const xFixed = (pts: number[]) => segs(pts).filter((l) => l[0] === l[3]).map((l) => l[0])
    const zFixed = (pts: number[]) => segs(pts).filter((l) => l[2] === l[5]).map((l) => l[2])
    // X: -160..160 in 10er-Schritten (33 Linien), Z: -150..150 (31)
    expect(xFixed(minor).length + xFixed(major).length).toBe(33)
    expect(zFixed(minor).length + zFixed(major).length).toBe(31)
    expect(new Set(xFixed(major))).toEqual(new Set([0, 50, -50, 100, -100, 150, -150]))
    expect(new Set(zFixed(major))).toEqual(new Set([0, 50, -50, 100, -100, 150, -150]))
    expect(frame.length / 6).toBe(4)
    expect(Math.max(...frame.filter((_, i) => i % 3 === 0))).toBe(165)
    expect(Math.max(...frame.filter((_, i) => i % 3 === 2))).toBe(160)
  })
  it("Bauraum als Drahtquader: 4 Pfeiler bis 325 mm + 4 Deckelkanten", () => {
    const v = volumeLines()
    expect(v.length / 6).toBe(8)
    expect(Math.max(...v.filter((_, i) => i % 3 === 1))).toBe(325)
  })
  it("Kamera rahmt standardmäßig das ganze Bett, auf Wunsch das Modell", () => {
    const bed = frameFor("bed", [60, 80, 40])
    expect(bed.radius).toBeCloseTo(Math.hypot(330, 320, 325) / 2, 3)   // Bett + Bauraum mit Deckel: halbe Raumdiagonale ≈ 281,5 mm
    const big = frameFor("bed", [700, 1000, 500])
    expect(big.radius).toBe(bed.radius)                      // ein riesiges Modell ändert den Bett-Rahmen nicht
    const m = frameFor("model", [60, 80, 40])
    expect(m.radius).toBeLessThan(80)
    expect(m.target[1]).toBe(40)
    expect(frameFor("model", null).radius).toBe(frameFor("bed", null).radius)
  })
  it("Sicht 1 schaut von oben, 3 von vorn, Abstand wächst mit dem Radius", () => {
    const top = viewPosition("1", [0, 40, 0], 50)
    expect(top[1]).toBeGreaterThan(40 + 100)
    expect(Math.abs(top[0])).toBeLessThan(1)
    const front = viewPosition("3", [0, 40, 0], 50)
    expect(front[2]).toBeGreaterThan(100)
    expect(front[1]).toBeGreaterThan(40)                  // leicht von oben (Bett bleibt als Fläche sichtbar)
    expect(front[1] - 40).toBeLessThan(front[2] / 5)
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
    expect(fmtLength(1000)).toBe("1 m")
    expect(fmtLength(1234)).toBe("1,23 m")
    expect(fmtLength(200)).toBe("20 cm")
    expect(fmtLength(81.94)).toBe("81,9 mm")
  })
})

describe("Auftragsleiste und Zuordnung", () => {
  it("laufende zuerst, dann neueste; beide Arten", () => {
    const out = queueEntries([job({ id: "a", created_at: 5 }), job({ id: "b", state: "running", active: true, progress: 0.4, created_at: 1 })],
      [prep({ job_id: "p", created_at: 9 }), prep({ job_id: "q", state: "running", created_at: 2 })])
    expect(out.map((e) => e.id)).toEqual(["q", "b", "p", "a"])
    expect(out.find((e) => e.id === "b")?.progress).toBe(0.4)
    expect(out.find((e) => e.id === "p")?.label).toBe("roboter")
    expect(out.find((e) => e.id === "a")?.label).toBe("roboter")
    expect(queueEntries([job({ model_file: "roboter-2.glb" })], [])[0].label).toBe("roboter-2")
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
  it("„Für den Druck“ ist immer da: keine Vorbereitung → Hinweis + Knopf", () => {
    const html = renderToStaticMarkup(<PrintBox job={job()} latest={null} done={null} onGoPrepare={() => {}} fileHref={() => ""} />)
    expect(html).toContain("studio.print_none")
    expect(html).toContain("studio.print_go")
    expect(renderToStaticMarkup(<PrintBox job={null} latest={null} done={null} onGoPrepare={() => {}} fileHref={() => ""} />)).toBe("")
  })
  it("„Für den Druck“: Ampel mit Downloads; Fehlschlag oben, letztes gutes Ergebnis bleibt", () => {
    const done = prep({ report: { watertight: true, fits_h3c: false, size_mm: [60.8, 39, 81.9], volume_cm3: 71.48, triangles: 192604, base_mm: 2, base_done: true, warnings: ["Achtung"] } })
    const html = renderToStaticMarkup(<PrintBox job={job()} latest={done} done={done} onGoPrepare={() => {}} fileHref={(_p, k) => `/f/${k}`} />)
    expect(html).toContain('data-light="ok"')
    expect(html).toContain('data-light="bad"')
    expect(html).toContain("71,5 cm³")
    expect(html).toContain("Achtung")
    expect(html).toContain('href="/f/3mf"')
    expect(html).toContain("studio.print_again")
    const failed = prep({ job_id: "p2", state: "failed", error: { code: "bild3d_blender_missing", text: "Blender fehlt. Admin fragen. (Blender ist nicht installiert (System → Erweiterungen).)" } })
    const both = renderToStaticMarkup(<PrintBox job={job()} latest={failed} done={done} onGoPrepare={() => {}} fileHref={(_p, k) => `/f/${k}`} />)
    expect(both).toContain("Blender fehlt. Admin fragen.</span>")             // Detail nicht doppelt im Text …
    expect(both).toContain('title="Blender ist nicht installiert (System → Erweiterungen). · bild3d_blender_missing"')   // … sondern im Tooltip
    expect(both).toContain("studio.print_last_good")
    expect(both).toContain('href="/f/stl"')
    const running = renderToStaticMarkup(<PrintBox job={job()} latest={prep({ state: "running" })} done={null} onGoPrepare={() => {}} fileHref={() => ""} />)
    expect(running).toContain("studio.print_running")
  })
  it("Szenen-Status: nichts gewählt, läuft mit Balken, fehlgeschlagen, fertig = nichts", () => {
    expect(renderToStaticMarkup(<SceneStatus job={null} prep={null} />)).toContain("studio.status_none")
    const run = renderToStaticMarkup(<SceneStatus job={job({ state: "running", active: true, progress: 0.42, has_model: false })} prep={null} />)
    expect(run).toContain("studio.status_creating")
    expect(run).toContain('aria-valuenow="42"')
    expect(renderToStaticMarkup(<SceneStatus job={job({ state: "failed", has_model: false, error: { code: "x", text: "Kein Backend" } })} prep={null} />))
      .toContain("Kein Backend")
    expect(renderToStaticMarkup(<SceneStatus job={job()} prep={prep()} />)).toBe("")
    expect(renderToStaticMarkup(<SceneStatus job={job()} prep={prep({ state: "running" })} />)).toContain("studio.status_preparing")
  })
  it("Modell-Leiste: Neu-Knopf, Chips mit Zustand, gewählter markiert, laufender mit Prozent", () => {
    const html = renderToStaticMarkup(<ModelStrip onSelect={() => {}} onNew={() => {}} selectedId="b"
      jobs={[job({ id: "a" }), job({ id: "b", name: "drache", state: "running", active: true, progress: 0.3, has_model: false })]} />)
    expect(html).toContain('data-testid="bild3d-new"')
    expect(html).toContain('data-model="b" aria-pressed="true"')
    expect(html).toContain("30 %")
    expect(renderToStaticMarkup(<ModelStrip jobs={[]} selectedId={null} onSelect={() => {}} onNew={() => {}} />)).toContain("studio.no_models_yet")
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

describe("Bildauswahl mit Vorschau", () => {
  const thumb = (p: string) => `/t?path=${encodeURIComponent(p)}`
  it("Kacheln mit Vorschau-URL, Dateiname, gewählte markiert, träge geladen", () => {
    const html = renderToStaticMarkup(<ImagePicker images={["bilder/roboter.png", "a/b/drache.webp"]} picked="a/b/drache.webp" onPick={() => {}} thumb={thumb} />)
    // ohne IntersectionObserver (Test-Umgebung) sofort laden; im Browser erst beim Reinscrollen (data-src bleibt)
    expect(html).toContain('src="/t?path=bilder%2Froboter.png"')
    expect(html).toContain('data-src="/t?path=bilder%2Froboter.png"')
    expect(html).toContain(">drache.webp<")
    expect(html).toContain('data-image="a/b/drache.webp" class=')
    expect(html).toMatch(/aria-pressed="true"[^>]*data-image="a\/b\/drache.webp"/)
    expect(html).not.toContain('type="search"')                // Suche erst ab 9 Bildern
  })
  it("viele Bilder: alle im eigenen Scrollfeld (füllt den Platz), kein Nachlade-Knopf; ab 9 Suchfeld; ohne Bilder Hinweis", () => {
    const many = Array.from({ length: 150 }, (_, i) => `bilder/b${i}.png`)
    const html = renderToStaticMarkup(<ImagePicker images={many} picked="" onPick={() => {}} thumb={thumb} />)
    expect(html).toContain('type="search"')
    expect(html.match(/data-image=/g)?.length).toBe(150)
    expect(html).toMatch(/class="min-h-\[120px\] flex-1 overflow-y-auto[^"]*" data-testid="bild3d-imagepicker-scroll"/)
    expect(html).not.toContain("create_more")
    expect(html.replace(/&quot;/g, '"')).toContain('studio.create_count:{"count":150,"total":150}')
    expect(renderToStaticMarkup(<ImagePicker images={[]} picked="" onPick={() => {}} thumb={thumb} />)).toContain("studio.create_pick_empty")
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
    expect(html).toContain("studio.printer_camera")
    expect(html).not.toContain("<img")                          // Kamerabild erst auf Klick, nie Dauerstrom
    expect(fmtMinutes(5)).toBe("5 min")
  })
  it("voller H3C-Status: Kammer, Schicht, Auftrag, Platte, Fehler/HMS, AMS mit aktivem Slot", () => {
    const html = renderToStaticMarkup(<PrinterTab onChanged={() => {}} printers={[{
      id: "d1", name: "H3C", host: "192.168.1.50", serial: "ABC", model: "H3C", created_at: 1, last_seen_at: 2,
      has_access_code: true, status: {
        gcode_state: "RUNNING", subtask_name: "hh_halter2", layer_num: 12, total_layer_num: 400, mc_percent: 19,
        mc_remaining_time: 42, nozzle_temper: 220, nozzle_target_temper: 220, bed_temper: 55, bed_target_temper: 55,
        chamber_temper: 30, plate: { id: "P0103", name: "Textured PEI" }, lights: { chamber_light: "on" },
        print_error: { code: "0300_400C", text: "Die Aufgabe wurde abgebrochen." },
        hms: [{ code: "0300_0100_0001_0007", text: "Heizbett defekt", severity: "fatal" }],
        ams: [
          { unit: "32", slot: 0, empty: false, material: "PLA", name: "PLA Palette", color: "#0090DA", remain: 86, active: false },
          { unit: "32", slot: 1, empty: true, material: null, name: null, color: null, remain: null, active: false },
          { unit: "32", slot: 8, empty: false, material: "PLA", name: null, color: "#FFFFFF", remain: 80, active: true },
        ],
      },
    }]} />)
    for (const s of ["hh_halter2", "12 / 400", "19 % · 42 min", "30 °C", "Textured PEI", "studio.printer_light_on",
      "0300_400C: Die Aufgabe wurde abgebrochen.", "HMS 0300_0100_0001_0007: Heizbett defekt", "PLA 86 %", "studio.printer_ams_empty",
      "background:#0090DA"]) expect(html).toContain(s)
    expect(html.match(/data-active="true"/g)?.length).toBe(1)
    expect(html).toMatch(/data-slot="8" data-active="true"/)
  })
  it("D5: Phase deutsch und Hotend-Regal mit 9 Kacheln (Tills H3C: 1/3/5/7/9 belegt, 8 = TPU)", () => {
    const farben: Record<number, [string, number]> = { 1: ["#0090DA", 0], 3: ["#E24585", 2], 5: ["#FCE300", 4], 7: ["#000000", 6], 9: ["#FFFFFF", 8] }
    const hotends = Array.from({ length: 9 }, (_, i) => {
      const n = i + 1
      const f = farben[n]
      return { nozzle: n, type: n === 8 ? "HT01" : "HS01", flow: n === 8 ? "TPU" : "Standard", loaded: !!f,
        color: f ? f[0] : null, source_slot: f ? f[1] : null, wear: 0 }
    })
    const html = renderToStaticMarkup(<PrinterTab onChanged={() => {}} printers={[{
      id: "d1", name: "H3C", host: "192.168.1.50", serial: "ABC", model: "H3C", created_at: 1, last_seen_at: 2,
      has_access_code: true, status: { gcode_state: "RUNNING", stage: "Düsen-Versatz kalibrieren", stage_id: 39, hotends },
    }]} />)
    expect(html).toContain("studio.printer_stage")
    expect(html).toContain("Düsen-Versatz kalibrieren")
    expect(html).toContain("data-hotends")
    expect(html.match(/data-nozzle="/g)?.length).toBe(9)
    expect(html.match(/data-loaded="true"/g)?.length).toBe(5)
    expect(html.match(/studio\.printer_hotend_empty/g)?.length).toBe(4)
    for (const c of ["#0090DA", "#E24585", "#FCE300", "#000000", "#FFFFFF"]) expect(html).toContain(`background:${c}`)
    expect(html).toMatch(/data-nozzle="8"[^>]*title="HT01 · TPU/)
    expect(html).toContain(">TPU<")
    expect(html).toContain(">S9<")                                // Düse 9 aus AMS-Slot 9 (Index 8)
  })
  it("D5: ohne Phase und ohne Regal (Leerlauf, alter Status) keine Zeile, keine Kacheln", () => {
    const html = renderToStaticMarkup(<PrinterTab onChanged={() => {}} printers={[{
      id: "d1", name: "H3C", host: "192.168.1.50", serial: "ABC", model: "H3C", created_at: 1, last_seen_at: 2,
      has_access_code: true, status: { gcode_state: "FINISH", stage: null, stage_id: -1 },
    }]} />)
    expect(html).not.toContain("studio.printer_stage")
    expect(html).not.toContain("data-hotends")
    expect(flowShort("High Flow")).toBe("HF")
    expect(flowShort("Standard")).toBe("S")
  })
})

describe("Drucker steuern (DA4)", () => {
  const base = { id: "d1", name: "H3C", host: "192.168.1.50", serial: "ABC", model: "H3C", created_at: 1, last_seen_at: 2, has_access_code: true }
  it("Knöpfe je Zustand: läuft → Pause/Abbrechen/Tempo, pausiert → Weiter/Abbrechen/Tempo, fertig → nur Licht", () => {
    expect(controlsFor("RUNNING")).toEqual({ pause: true, resume: false, stop: true, speed: true })
    expect(controlsFor("PAUSE")).toEqual({ pause: false, resume: true, stop: true, speed: true })
    expect(controlsFor("FINISH")).toEqual({ pause: false, resume: false, stop: false, speed: false })
    expect(controlsFor(undefined)).toEqual({ pause: false, resume: false, stop: false, speed: false })
    const run = renderToStaticMarkup(<PrinterControls onChanged={() => {}} p={{ ...base,
      status: { gcode_state: "RUNNING", spd_lvl: 3, lights: { chamber_light: "on" } } }} />)
    for (const k of ["studio.printer_pause", "studio.printer_stop", "studio.printer_speed", "studio.printer_light_switch_off"]) expect(run).toContain(k)
    expect(run).not.toContain("studio.printer_resume")
    expect(run.match(/<option/g)?.length).toBe(4)
    expect(run).toMatch(/<option value="3" selected="">studio.printer_speed_3/)
    expect(run).not.toContain("data-stop-confirm")                 // Rückfrage erst nach Klick
    const paused = renderToStaticMarkup(<PrinterControls onChanged={() => {}} p={{ ...base, status: { gcode_state: "PAUSE", lights: { chamber_light: "off" } } }} />)
    expect(paused).toContain("studio.printer_resume")
    expect(paused).not.toContain("studio.printer_pause<")
    expect(paused).toContain("studio.printer_light_switch_on")
    const idle = renderToStaticMarkup(<PrinterControls onChanged={() => {}} p={{ ...base, status: { gcode_state: "FINISH" } }} />)
    expect(idle).toContain("studio.printer_light_switch_on")
    for (const k of ["studio.printer_pause", "studio.printer_resume", "studio.printer_stop", "data-speed"]) expect(idle).not.toContain(k)
  })
  it("Abbrechen: Rückfrage mit Ja/Nein; Stop geht nur mit confirm: true raus", () => {
    const html = renderToStaticMarkup(<StopConfirm busy={false} onYes={() => {}} onNo={() => {}} />)
    for (const k of ['role="alertdialog"', "studio.printer_stop_confirm", "studio.printer_stop_yes", "studio.printer_stop_no"]) expect(html).toContain(k)
    const api = readFileSync(new URL("../api.ts", import.meta.url).pathname, "utf8")
    expect(api).toMatch(/printerStop: [^\n]*\n\s*api\.post\(`\$\{BASE\}\/printers\/\$\{encodeURIComponent\(id\)\}\/stop`, \{ confirm: true \}\)/)
    expect(api).toContain("/speed`, { level })")
    expect(api).toContain("/light`, { on })")
  })
  it("ohne Zugangscode keine Steuerung im Reiter", () => {
    const html = renderToStaticMarkup(<PrinterTab onChanged={() => {}} printers={[{ ...base, has_access_code: false, status: { gcode_state: "RUNNING" } }]} />)
    expect(html).not.toContain("data-printer-controls")
    const mit = renderToStaticMarkup(<PrinterTab onChanged={() => {}} printers={[{ ...base, status: { gcode_state: "RUNNING" } }]} />)
    expect(mit).toContain("data-printer-controls")
  })
})

describe("Texte", () => {
  it("deutsch und englisch haben dieselben Schlüssel, nichts leer", () => {
    expect(Object.keys(studioEn).sort()).toEqual(Object.keys(studioDe).sort())
    for (const v of [...Object.values(studioDe), ...Object.values(studioEn)]) expect(v.trim()).not.toBe("")
  })
  it("jeder im Studio benutzte Schlüssel studio.* existiert", () => {
    const dir = new URL(".", import.meta.url).pathname
    const files = ["StudioPage.tsx", "StudioScene.tsx", "CreateTab.tsx", "ImagePicker.tsx", "PrepareTab.tsx", "PrintBox.tsx", "SceneStatus.tsx", "ModelStrip.tsx", "PrinterTab.tsx", "PrinterDetails.tsx", "PrinterHotends.tsx", "PrinterControls.tsx", "PrinterAddForm.tsx",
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
