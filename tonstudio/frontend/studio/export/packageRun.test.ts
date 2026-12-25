// Export-Paket ohne Browser: Der Klang ist nachgestellt, alles andere ist echt. Mit echtem Klang: tests/test_package_browser.py.
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FRAME_BYTES, pcm24 } from "../../engine/pcm24"
import type { StemPlan } from "../../engine/stemPlan"
import type { Song } from "../../types"

type Take = (stem: StemPlan & { index: number; count: number; sides: Float32Array[] }) => Promise<void>
const api = vi.hoisted(() => ({ createPackage: vi.fn(), finishPackage: vi.fn(), createExport: vi.fn(), exports: vi.fn(), deleteExport: vi.fn(async () => ({})), part: vi.fn(), score: vi.fn() }))
const klang = vi.hoisted(() => ({ mix: vi.fn(), stems: vi.fn(), missing: vi.fn() }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
vi.mock("../../api", async (original) => ({ ...(await original<object>()), tonstudioApi: { ...api, lyrics: async () => ({ version: 0, text: "" }) }, putPackagePart: api.part, putPackageScore: api.score }))
vi.mock("../../engine/offline", async (original) => ({ ...(await original<object>()), renderOffline: klang.mix }))
vi.mock("../../engine/stems", () => ({ renderStems: klang.stems }))
vi.mock("../player", async (original) => ({ ...(await original<object>()), sampleRate: () => 48000 }))
vi.mock("../samples", () => ({ samplesFor: () => ({ fork: () => ({ missing: klang.missing }) }) }))
import { planStems } from "../../engine/stemPlan"
import { usePlayer } from "../player"
import { useStudio } from "../store"
import { percent } from "./exportModel"
import { cancelExport, exportAnyway, startExport, useExport } from "./exportStore"
import type { ExportOptions } from "./job"

const RATE = 48000, FRAMES = 2 * RATE
const clip = { id: "c", source_rel: "a.wav", t_start: 0, src_start: 0, src_end: 2, gain_db: 0, fade_in: 0, fade_out: 0 }
const ton = (id: string, name: string, more = {}) => ({ id, name, kind: "audio", clips: [clip], mute: false, solo: false, gain_db: 0, pan: 0, ...more })
const noten = { id: "m", name: "Orgel", kind: "midi", instrument: { bank: 0, program: 16, drums: false }, delay_ms: 0, mute: false, solo: false, gain_db: 0, pan: 0, parts: [{ id: "b", pattern_id: "n", tick_start: 0, length: 1920, offset: 0, mute: false, transpose: 0, velocity: 0 }] }
const lied = (tracks: object[]) => ({
  id: "s", version: 3, title: "Lied", ppq: 480, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], patterns: { n: { id: "n", name: "", length: 1920, notes: [[0, 480, 60, 100], [960, 480, 64, 100]], events: [], grid: {} } },
  sections: [], groups: [], master: { gain_db: 0, loudness_lufs: -14 }, score: { ref: null }, key: null, tracks,
}) as unknown as Song
const WAHL: ExportOptions = { kind: "package", name: "Lied", format: "wav", bits: 24, bitrate: 320, sample_rate: RATE, range: "song", loudness: "mixer" }
const klangVon = (wert: number, frames: number) => [0, 1].map(() => new Float32Array(frames).fill(wert))
/** Wie der echte Render: erst rechnen, dann jede Spur abgeben */
const rechneSpuren = (werte = [0.1, 0.2, 0.3]) => async (song: Song, _r: unknown, _b: unknown, take: Take, { signal, progress, frames }: { signal: AbortSignal; progress: (n: number) => void; frames: number }) => {
  const plans = planStems(song)
  for (const [index, plan] of plans.entries()) {
    for (const teil of [0.5, 1]) progress((index + teil) / plans.length)
    signal.throwIfAborted()
    await take({ ...plan, index, count: plans.length, sides: klangVon(werte[index], frames) })
  }
}

let log: string[], oben: Map<number, number[]>, stand: { prozent: number; stem: string | null; step: string | null }[], aus: () => void
const dreiSpuren = () => lied([ton("a", "Bass"), noten, ton("b", "")])
const starten = async (wahl: Partial<ExportOptions> = {}) => { await startExport({ ...WAHL, ...wahl }); return useExport.getState() }

beforeEach(() => {
  for (const f of [...Object.values(api), ...Object.values(klang)]) f.mockReset()
  log = []; oben = new Map(); stand = []
  api.deleteExport.mockResolvedValue({})
  api.createPackage.mockImplementation(async () => { log.push("anlegen"); return { export_id: "x", part_bytes: 300_000, paths: [] } })
  api.part.mockImplementation(async (_p, _x, datei: number, n: number, data: Uint8Array) => { log.push(`${datei}/${n}`); oben.set(datei, [...(oben.get(datei) ?? []), data.length]); return new Response("{}") })
  api.score.mockImplementation(async () => { log.push("noten"); return new Response("{}") })
  api.finishPackage.mockImplementation(async () => { log.push("fertig"); return { export_id: "x", format: "zip" } })
  klang.missing.mockResolvedValue([])
  klang.mix.mockImplementation(async (_s, { from, to }) => { const n = Math.round((to - from) * RATE), s = klangVon(0.5, n); for (const x of s) x.fill(0, FRAMES); return { getChannelData: (i: number) => s[i] } })
  klang.stems.mockImplementation(rechneSpuren())
  cancelExport(); useExport.setState({ files: [] }); useStudio.setState({ projectId: "p", song: dreiSpuren() }); usePlayer.setState({ loop: null })
  aus = useExport.subscribe((s) => { if (s.step) stand.push({ prozent: percent(s.step, s.share, s.asked?.options.kind), stem: s.stem && `${s.stem.name}|${s.stem.n}|${s.stem.of}`, step: s.step }) })
})
afterEach(() => aus())

describe("Export-Paket", () => {
  it("Mix, Einzelspuren, Noten, fertig: jede Datei ganz und gleich lang, der Reihe nach", async () => {
    const s = await starten()
    expect([s.step, s.error, s.file?.format]).toEqual(["done", null, "zip"])
    const bytes = FRAMES * FRAME_BYTES, dateien = [0, 1, 2, 3]
    expect(log).toEqual(["anlegen", ...dateien.flatMap((d) => [`${d}/0`, `${d}/1`]), "noten", "fertig"])
    expect(dateien.map((d) => oben.get(d)!.reduce((a, b) => a + b))).toEqual(dateien.map(() => bytes))
    expect(api.createPackage.mock.calls[0][1]).toMatchObject({ audio: "wav", bits: 24, sample_rate: RATE, frames: FRAMES, song_id: "s", song_version: 3, files: [{ kind: "mix" }, { name: "Bass" }, { name: "Orgel" }, { name: "" }] })
    expect(api.part.mock.calls[2][4]).toEqual(pcm24(klangVon(0.1, FRAMES), 0, 300_000))
    expect(klang.stems.mock.calls[0][4].frames).toBe(FRAMES)
    expect(s.report).toMatchObject({ duration: 2, stems: { count: 3, clipped: [] } })
    expect([api.createExport.mock.calls.length, api.deleteExport.mock.calls.length]).toEqual([0, 0])
  })
  it("der Balken steigt nur, der Text nennt die Spur", async () => {
    await starten()
    const werte = stand.map((x) => x.prozent)
    expect(werte).toEqual([...werte].sort((a, b) => a - b)); expect(new Set(werte).size).toBeGreaterThan(10)
    expect([...new Set(stand.map((x) => x.step))]).toEqual(["check", "render", "adjust", "upload", "stems", "convert", "done"])
    expect([...new Set(stand.filter((x) => x.step === "stems").map((x) => x.stem))]).toEqual(["Bass|1|3", "Orgel|2|3", "|3|3"])
    expect(stand.filter((x) => x.step !== "stems").every((x) => x.stem === null)).toBe(true)
    expect(stand.filter((x) => x.step === "convert").map((x) => x.prozent), "beim Packen ist noch nicht fast alles fertig").toEqual([90])
  })
  it("der Mix ist aus dem Speicher, bevor die Einzelspuren rechnen", async () => {
    setFlagsFromString("--expose-gc")
    const gc = runInNewContext("gc") as () => void, fest: WeakRef<ArrayBuffer>[] = []; let lebt = true
    klang.mix.mockImplementation(async () => { const s = klangVon(0.5, FRAMES); fest.push(...s.map((x) => new WeakRef(x.buffer as ArrayBuffer))); return { getChannelData: (i: number) => s[i] } })
    klang.stems.mockImplementation(async (...a: Parameters<ReturnType<typeof rechneSpuren>>) => {
      klang.mix.mockClear()          // sonst hält die Nachstellung ihr Ergebnis fest
      for (let i = 0; i < 20 && lebt; i++) { await new Promise((go) => setTimeout(go, 5)); gc(); lebt = fest.some((r) => r.deref()) }
      await rechneSpuren()(...a)
    })
    api.part.mockImplementation(async () => new Response("{}"))
    expect((await starten()).step).toBe("done")
    expect([fest.length, lebt]).toEqual([2, false])
  })
  it("Noten nur mit MIDI-Spuren und nur aus dem Loop", async () => {
    useStudio.setState({ song: lied([ton("a", "Bass")]) }); await starten()
    expect(api.score).not.toHaveBeenCalled()
    const groesse = async (loop: { from: number; to: number } | null) => { api.score.mockClear(); useStudio.setState({ song: dreiSpuren() }); usePlayer.setState({ loop }); await starten({ range: loop ? "loop" : "song" }); return (api.score.mock.calls[0][2] as ArrayBuffer).byteLength }
    const [ganz, halb] = [await groesse(null), await groesse({ from: 0, to: 480 })]
    expect(ganz - halb).toBeGreaterThanOrEqual(8)          // eine Note weniger
    expect(klang.stems.mock.lastCall![1]).toMatchObject({ from: 0, to: 0.5 })
  })
  it("Einzelspuren über 0 dB werden genannt", async () => {
    klang.stems.mockImplementation(rechneSpuren([1.2, 0.2, 1.01]))
    expect((await starten()).report?.stems?.clipped).toEqual([{ name: "Bass", n: 1, of: 3 }, { name: "", n: 3, of: 3 }])
  })
})

describe("Paket: wenn etwas schiefgeht", () => {
  it.each([["beim Mix", "0/1"], ["mitten in den Einzelspuren", "2/0"], ["bei den Noten", "noten"], ["beim Packen", "fertig"]])("Abbruch %s räumt auf und meldet nichts mehr", async (_wo, wann) => {
    const stoppen = async (zeile: string) => { log.push(zeile); if (zeile === wann) cancelExport() }
    api.part.mockImplementation(async (_p, _x, d, n) => { await stoppen(`${d}/${n}`); return new Response("{}") })
    api.score.mockImplementation(async () => { await stoppen("noten"); return new Response("{}") })
    api.finishPackage.mockImplementation(async () => { await stoppen("fertig"); return new Promise(() => undefined) })
    const s = await starten()
    expect([s.step, s.error, s.stem, s.files]).toEqual([null, null, null, []])
    expect(api.deleteExport.mock.calls).toEqual([["p", "x"]]); expect(log.at(-1)).toBe(wann)
  })
  it("lehnt der Server ein Stück ab, ist sofort Schluss und das Angefangene weg", async () => {
    api.part.mockImplementation(async (_p, _x, d) => d === 2 ? new Response(JSON.stringify({ detail: { code: "disk_full" } }), { status: 507 }) : new Response("{}"))
    const s = await starten()
    expect(s).toMatchObject({ step: null, error: { status: 507, code: "disk_full" } })
    expect(api.part.mock.calls.filter((c) => c[2] >= 2).length).toBe(1); expect(api.deleteExport.mock.calls).toEqual([["p", "x"]]); expect(api.finishPackage).not.toHaveBeenCalled()
  })
  it("kurze Störungen bei Spur und Noten schaden nicht, das Packen wird nach einem Abriss wieder gefragt", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    try {
      let spur = 0, midi = 0, packen = 0
      api.part.mockImplementation(async (_p, _x, d, n) => { if (d === 1 && n === 1 && ++spur < 3) throw new TypeError("Netz"); return new Response("{}") })
      api.score.mockImplementation(async () => new Response("{}", { status: ++midi < 2 ? 503 : 200 }))
      api.finishPackage.mockImplementation(async () => { if (++packen < 3) throw Object.assign(new Error("Zeit"), { status: 504 }); return { export_id: "x", format: "zip" } })
      const lauf = starten(); let da = false; void lauf.then(() => { da = true })
      while (!da) { await vi.advanceTimersByTimeAsync(500); await new Promise((go) => setImmediate(go)) }
      expect((await lauf).step).toBe("done"); expect([spur, midi, packen, api.deleteExport.mock.calls.length]).toEqual([3, 2, 3, 0])
    } finally { vi.useRealTimers() }
  })
  it("abgelehnte Noten bringen den Grund vom Server mit", async () => {
    api.score.mockResolvedValue(new Response(JSON.stringify({ detail: { code: "score_rejected", params: { message: "zu groß" } } }), { status: 413 }))
    expect((await starten()).error).toMatchObject({ code: "score_rejected", params: { message: "zu groß" } })
  })
  it("Stille, zu lang, nichts da und fehlende Dateien: wie beim einzelnen Export, ohne etwas anzulegen", async () => {
    klang.mix.mockResolvedValueOnce({ getChannelData: () => new Float32Array(FRAMES) })
    expect((await starten()).error).toMatchObject({ code: "silent" })
    useStudio.setState({ song: lied([ton("a", "Lang", { clips: [{ ...clip, src_end: 20_000 }] })]) }); expect((await starten()).error).toMatchObject({ code: "too_long" })
    useStudio.setState({ song: lied([]) }); expect((await starten()).error).toMatchObject({ code: "empty" })
    useStudio.setState({ song: dreiSpuren() }); klang.missing.mockResolvedValue([{ source: "a.wav", trackIds: ["a"], error: null }])
    expect((await starten()).error).toMatchObject({ code: "missing" }); expect([api.createPackage.mock.calls.length, api.deleteExport.mock.calls.length]).toEqual([0, 0])
    await exportAnyway(); expect(useExport.getState()).toMatchObject({ step: "done", missing: [{ source: "a.wav" }] })
  })
})
