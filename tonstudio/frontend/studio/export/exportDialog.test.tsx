// Zustände des Dialogs und des Knopfs, ohne Browser gerendert, dazu gemerkte Wahl, Fortschritt und Fehlertexte.
import { renderToStaticMarkup } from "react-dom/server"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
vi.mock("../StudioDialog", () => ({ StudioDialog: ({ title, children, footer }: { title: string; children: React.ReactNode; footer: React.ReactNode }) => <div role="dialog" aria-label={title}>{children}<footer>{footer}</footer></div> }))
// Beim Rendern ohne Browser liefert zustand sonst immer den Anfangszustand.
const { live } = vi.hoisted(() => ({
  live: <T extends { getState: () => unknown }>(hook: T): T => Object.assign((pick?: (s: unknown) => unknown) => (pick ? pick(hook.getState()) : hook.getState()), hook),
}))
vi.mock("./exportStore", async (original) => { const real = await original<typeof import("./exportStore")>(); return { ...real, useExport: live(real.useExport) } })
vi.mock("../store", async (original) => { const real = await original<typeof import("../store")>(); return { ...real, useStudio: live(real.useStudio) } })
vi.mock("../player", async (original) => { const real = await original<typeof import("../player")>(); return { ...real, usePlayer: live(real.usePlayer) } })

import i18n, { changeLanguage, i18nReady } from "@/i18n"
import { EngineError } from "../../engine/errors"
import { registerTonstudioErrors } from "../../errors"
import { registerTonstudioTexts } from "../../texts"
import type { ExportFile, Song } from "../../types"
import { usePlayer } from "../player"
import { useStudio } from "../store"
import { ExportButton } from "./ExportButton"
import { ExportDialog } from "./ExportDialog"
import { exportErrorText, formatFor, isOff, openIds, kindText, percent, readChoice, sizeText, stepsOf } from "./exportModel"
import { exportAnyway, useExport } from "./exportStore"
import { ExportError, type ExportProblem, type ExportReport } from "./job"

const song = { id: "s", title: "Mein Lied", tracks: [{ id: "a", name: "Beat" }], master: { gain_db: 0, loudness_lufs: -16 } } as unknown as Song
const file: ExportFile = { export_id: "e", song_id: "s", name: "Mein Lied", format: "flac", bits: 24, bitrate: 320, sample_rate: 44100, duration: 125.4, bytes: 23_400_000, created_at: "2026-12-24T10:00:00Z", created_by: "a" }
const report = (more: Partial<ExportReport> = {}): ExportReport => ({ loudness: -14.2, peakDb: -1.3, truePeakDb: -1, duration: 125.4, gainDb: 3, limited: false, target: -14, offBy: -0.2, over: null, ...more })
const zeig = (state: object) => { useExport.setState(state); return renderToStaticMarkup(<ExportDialog onClose={() => undefined} />).replaceAll("&quot;", '"') }
const serverFehler = (code: string, params = {}) => Object.assign(new Error("Satz vom Server"), { status: 409, code, params })

beforeAll(async () => { await i18nReady; registerTonstudioTexts(); registerTonstudioErrors(); await changeLanguage("de") })
beforeEach(() => {
  useStudio.setState({ song, projectId: "p" }); usePlayer.setState({ loop: null })
  useExport.setState({ projectId: "p", step: null, share: 0, stem: null, asked: null, error: null, missing: [], report: null, file: null, files: [] })
})

describe("Dialog", () => {
  it("Einstellungen: Songtitel, Vorgaben, Loop nur, wenn einer steht", () => {
    const html = zeig({})
    expect(html).toContain('value="Mein Lied"'); expect(html).toContain("Export starten"); expect(html).toContain("24 Bit"); expect(html).not.toContain("kbit/s")
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*value="loop"/); expect(html).toContain("Taktlineal"); expect(html).toContain("Auf Zielwert bringen (-16,0 LUFS)")
    usePlayer.setState({ loop: { from: 0, to: 960 } })
    expect(zeig({})).not.toMatch(/disabled=""[^>]*value="loop"/)
  })
  it.each(stepsOf("file"))("läuft: %s mit Balken, Abbrechen und Schließen", (step) => {
    const html = zeig({ step, share: 0.5 })
    expect(html).toMatch(new RegExp(`role="progressbar"[^>]*aria-valuenow="${percent(step, 0.5)}"`)); expect(html).toContain(`Schritt ${stepsOf("file").indexOf(step) + 1} von 5:`)
    expect(html).toContain("Abbrechen"); expect(html).toContain("Im Hintergrund weiter"); expect(html).not.toContain("Export starten")
  })
  it("fehlende Dateien: welche, auf welcher Spur, mit Rückfrage", () => {
    const html = zeig({ error: new ExportError("missing"), missing: [{ source: "clips/kick.wav", trackIds: ["a"], error: null }] })
    expect(html).toContain("Eine Datei fehlt"); expect(html).toContain("kick.wav (Beat)"); expect(html).toContain("Trotzdem exportieren"); expect(html).toContain("Abbrechen")
  })
  it("Rückfrage und Bestellung überstehen das Schließen, beim Songwechsel verschwinden sie", async () => {
    const options = { kind: "file", name: "Refrain Demo", format: "mp3", bits: 24, bitrate: 192, sample_rate: 44100, loudness: "mixer", range: "loop" } as const
    const asked = { options, songId: "s", loop: { from: 0, to: 960 } }, missing = [{ source: "weg.wav", trackIds: [], error: null }]
    expect(zeig({ asked, step: "render" })).not.toContain("Refrain"); usePlayer.setState({ loop: { from: 0, to: 960 } })
    const html = zeig({ asked, step: null, error: new Error("x") }); expect(html).toContain('value="Refrain Demo"'); expect(html).toMatch(/<input[^>]*checked=""[^>]*value="loop"/)
    zeig({ asked, step: null, error: new ExportError("missing"), missing })
    useStudio.setState({ song: { ...song, title: "Geändert" } }); expect(useExport.getState().asked).toBe(asked)
    useStudio.setState({ song: { ...song, id: "anderer" } }); expect(useExport.getState()).toMatchObject({ asked: null, error: null, missing: [] })
    await exportAnyway(); expect(useExport.getState()).toMatchObject({ step: null, error: null })
  })
  it("fertig: Werte in Worten, ohne Hinweis, wenn alles passt", () => {
    const html = zeig({ step: "done", file, report: report(), files: [file] })
    for (const text of ["„Mein Lied“ ist fertig.", "2:05", "-14,2 LUFS", "-1,0 dB", "begrenzt wurde nichts", "Herunterladen", "FLAC, 24 Bit, 44,1 kHz", "23,4 MB"]) expect(html).toContain(text)
    expect(html).not.toContain("nicht erreicht"); expect(html).not.toContain("übersteuert:")
  })
  it.each<[Partial<ExportReport>, string]>([
    [{ offBy: -2.1, limited: true }, "die Datei ist 2,1 LU leiser"], [{ limited: true }, "hat der Limiter die lautesten Stellen leiser gemacht"], [{ target: null, offBy: null, over: "clipped" }, "Die Datei übersteuert"],
    [{ offBy: null, loudness: -Infinity }, "zu kurz oder zu leise"], [{ target: null, offBy: null, over: "between" }, "Knapp zu laut"], [{ target: null, offBy: null }, "An der Lautstärke wurde nichts geändert"],
  ])("fertig mit %o: %s", (more, text) => expect(zeig({ step: "done", file, report: report(more) })).toContain(text))
  it("trotz fehlender Dateien exportiert, das Ergebnis sagt es", () => {
    expect(zeig({ step: "done", file, report: report(), missing: [{ source: "x/bass.wav", trackIds: [], error: null }] })).toContain("Exportiert ohne: bass.wav")
  })
  it.each(["exports_full", "exports_open"])("%s führt zur Liste, angefangene lassen sich verwerfen", (code) => {
    const html = zeig({ error: serverFehler(code, { export_ids: ["x", "y"] }) })
    expect(html).toContain("Zu den fertigen Dateien"); expect(html).toContain('role="alert"'); expect(html).toContain("Export starten")
    expect(html.includes("2 angefangene Exporte verwerfen")).toBe(code === "exports_open")
  })
  it("zu große Dateien stehen mit Namen da", () => {
    const e = new EngineError("sample_too_large"), html = zeig({ error: e, missing: [{ source: "lang.wav", trackIds: ["a"], error: e }, { source: "weg.wav", trackIds: [], error: null }] })
    expect(html).toContain("zu groß für den Export"); expect(html).toContain("lang.wav (Beat)"); expect(html).not.toContain("weg.wav")
  })
})

describe("Paket", () => {
  const paket = { options: { kind: "package", name: "Alles", format: "flac", bits: 24, bitrate: 320, sample_rate: 48000, loudness: "target", range: "song" }, songId: "s", loop: null } as const
  it("Wahl im Dialog: ohne MP3, mit dem, was drin ist, und der Lautheit nur für den Mix", () => {
    const datei = zeig({}); expect(datei).toMatch(/<input[^>]*checked=""[^>]*value="file"/); expect(datei).toContain('value="mp3"'); expect(datei).not.toContain("nur für den Mix")
    const html = zeig({ asked: paket, error: new Error("x") }); expect(html).toMatch(/<input[^>]*checked=""[^>]*value="package"/); expect(html).not.toContain('value="mp3"')
    for (const text of ["Paket (ZIP)", "ohne Summen-Regler und Limiter", "nur für den Mix", "24 Bit", "48 kHz"]) expect(html).toContain(text)
  })
  it("war MP3 gemerkt, wird das Paket WAV", () => {
    expect([formatFor({ kind: "package", format: "mp3" }), formatFor({ kind: "package", format: "flac" }), formatFor({ kind: "file", format: "mp3" })]).toEqual(["wav", "flac", "mp3"])
    const html = zeig({ asked: { ...paket, options: { ...paket.options, format: "mp3" } }, error: new Error("x") }); expect(html).toMatch(/<input[^>]*checked=""[^>]*value="wav"/); expect(html).not.toContain("kbit/s")
  })
  it("Fortschritt nennt die Spur, auch ohne Namen", () => {
    const html = zeig({ step: "stems", share: 0.5, asked: paket, stem: { name: "Bass", n: 2, of: 5 } }); expect(html).toContain("Schritt 5 von 6: Einzelspuren: Bass, 2 von 5"); expect(html).toContain('aria-valuenow="64"')
    expect(zeig({ step: "stems", share: 0.5, asked: paket, stem: { name: "", n: 2, of: 5 } })).toContain("Einzelspuren: Spur 2 von 5")
  })
  it("Ergebnis und Liste sagen nichts, was der Eintrag nicht hergibt", () => {
    const zip = { ...file, format: "zip" } as ExportFile, html = zeig({ step: "done", file: zip, files: [zip], report: report({ stems: { count: 3, clipped: [{ name: "Bass", n: 1, of: 3 }, { name: "", n: 3, of: 3 }] } }) })
    for (const text of ["Paket (ZIP), 24 Bit, 44,1 kHz", "ZIP, 23,4 MB", "der Mix und 3 Einzelspuren", "über 0 dB gehen: Bass, Spur 3."]) expect(html).toContain(text)
    expect([kindText(zip, "en"), kindText({ ...file, format: "mp3" }, "de")]).toEqual(["Package (ZIP), 24 Bit, 44.1 kHz", "MP3, 320 kbit/s, 44,1 kHz"])
    expect(zeig({ step: "done", file: zip, report: report({ stems: { count: 1, clipped: [] } }) })).toContain("der Mix und eine Einzelspur")
  })
})

it("Knopf: gesperrt ohne Song, zeigt Lauf, Ergebnis und Fehler", () => {
  const knopf = (state: object) => { useExport.setState(state); return renderToStaticMarkup(<ExportButton />) }
  expect(knopf({})).not.toMatch(/\sdisabled=""/); useStudio.setState({ song: null }); expect(knopf({})).toMatch(/\sdisabled=""/)
  expect(knopf({ step: "render", share: 0.4 })).toContain("Export 27 %"); expect(knopf({ step: "done" })).toContain("Export fertig"); expect(knopf({ step: null, error: new Error("x") })).toContain("Export gescheitert")
})
it("gemerkte Wahl: Unbekanntes und Kaputtes fällt auf die Vorgabe zurück", () => {
  const start = { kind: "file", format: "wav", bits: 24, bitrate: 320, sample_rate: 48000, loudness: "mixer" }
  for (const text of ["", "kaputt", "null", "[]", '{"format":"ogg","bits":"16"}']) expect(readChoice(text)).toEqual(start)
  expect(readChoice('{"format":"mp3","bitrate":192,"loudness":"target","kind":"package","name":"alt"}')).toEqual({ ...start, kind: "package", format: "mp3", bitrate: 192, loudness: "target" })
})
it("der Balken springt nie zurück und steht erst fertig auf 100", () => {
  for (const kind of ["file", "package"] as const) {
    const werte = stepsOf(kind).flatMap((s) => [0, 0.5, 1].map((x) => percent(s, x, kind)))
    expect(werte).toEqual([...werte].sort((a, b) => a - b)); expect(Math.max(...werte)).toBe(99)
  }
  expect([percent("done", 1), percent(null, 0)]).toEqual([100, 0])
})
it("Größen und Abstand zum Ziel", () => {
  expect([sizeText(1.04e9, "de"), sizeText(400_000, "en")]).toEqual(["1,0 GB", "0.4 MB"])
  expect([-0.5, 0.5, -0.6, 0.6, null].map((offBy) => isOff(report({ offBy })))).toEqual([false, false, true, true, false])
})
describe("Fehler in beiden Sprachen", () => {
  const CODES = ["disk_full", "export_failed", "export_not_found", "export_too_long", "exports_full", "exports_open", "part_order", "part_too_large", "part_too_small", "part_unknown", "parts_missing"]
  it.each(["de", "en"])("%s: jeder Servercode hat einen Satz, auch ohne Text vom Server", (lang) => {
    const saetze = CODES.map((code) => exportErrorText(Object.assign(new Error(code), { status: 409, code }), lang, "offline", "server"))
    expect(new Set(saetze).size).toBe(CODES.length); for (const s of saetze) { expect(s).toMatch(/^[A-Z].{20,}\.$/); expect(s).not.toContain("{{") }
  })
  it("Verbindung weg, unbekannter Serverfehler und jedes Problem des Browsers", () => {
    expect(exportErrorText(new TypeError("Failed to fetch"), "de", "offline", "server")).toBe("offline"); expect(exportErrorText(Object.assign(new Error("HTTP 500"), { status: 500 }), "de", "offline", "server")).toBe("server")
    for (const p of ["no_song", "empty", "no_loop", "missing", "too_long", "silent"] satisfies ExportProblem[]) for (const lng of ["de", "en"]) expect(i18n.exists(`export_problem_${p}`, { ns: "tonstudio", lng })).toBe(true)
    expect([openIds(serverFehler("exports_open", { export_ids: ["x", 3] })), openIds(serverFehler("exports_full", { export_ids: ["x"] })), openIds(null)]).toEqual([["x"], [], []])
  })
})
