import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FRAME_BYTES, pcm24 } from "../../engine/pcm24"
import type { ExportOrder, Song } from "../../types"
import { exportRange, framesOf, leanSong } from "./range"

const api = vi.hoisted(() => ({ createExport: vi.fn(), finishExport: vi.fn(), exports: vi.fn(), deleteExport: vi.fn(async () => ({})), put: vi.fn() }))
vi.mock("../../api", () => ({ tonstudioApi: api, putExportPart: api.put }))
import { upload } from "./upload"

const clip = (source_rel: string, t_start: number) => ({ id: source_rel, source_rel, t_start, src_start: 0, src_end: 2, gain_db: 0, fade_in: 0, fade_out: 0 })
const lied = (tracks: object[], more = {}) => ({ tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], patterns: {}, groups: [], master: { gain_db: 0, loudness_lufs: -14 }, tracks, ...more }) as unknown as Song
const spur = (id: string, clips: object[], more = {}) => ({ id, kind: "audio", clips, mute: false, solo: false, gain_db: 0, pan: 0, ...more })

describe("Umfang", () => {
  it("ganzer Song bis zum Ende mit Ausklang, im Loop genau der Bereich", () => {
    const s = lied([spur("a", [clip("a", 3)])])
    expect(exportRange(s, null)).toMatchObject({ from: 0, keep: 5 })
    const hall = exportRange(lied([spur("a", [clip("a", 3)], { sends: { reverb: 1 } })]), null)!
    expect(hall.keep).toBeGreaterThan(6)
    expect(exportRange(s, { from: 960, to: 2880 })).toEqual({ from: 1, to: 3, keep: 3 })
    expect([exportRange(lied([]), null), exportRange(s, { from: 960, to: 960 })]).toEqual([null, null])
  })
  it("Stille bis zum Ende bleibt, dahinter nur, was noch klingt", () => {
    const side = new Float32Array(1000), r = { from: 0, to: 10, keep: 4 }
    expect(framesOf([side, side], r, 100)).toBe(400)
    side[622] = 0.01
    expect(framesOf([new Float32Array(1000), side], r, 100)).toBe(623)
    expect(framesOf([side], { from: 0, to: 10, keep: 10 }, 100)).toBe(1000)
  })
  it("nennt das Songende, damit lange Samples dahinter ausblenden, beim Loop nicht", () => {
    const s = lied([spur("a", [clip("a", 3)], { sends: { reverb: 1 } })]), ganz = exportRange(s, null)!
    expect(ganz.end).toBe(5); expect(ganz.to).toBeGreaterThan(ganz.keep + 10.2)
    expect(exportRange(s, { from: 960, to: 2880 })!.end).toBeUndefined()
  })
  it("ein stummer Auslöser behält seine Samples, andere stumme Spuren nicht", () => {
    const kette = { on: true, source: "m", pitch: null, amount_db: 12, attack_ms: 5, release_ms: 200 }, pads = { 36: { source_rel: "kick.wav" } }
    const midi = (id: string) => ({ id, kind: "midi", mute: true, solo: false, pads, parts: [] })
    const lean = leanSong(lied([spur("a", [clip("a1", 0)], { sidechain: kette }), midi("m"), midi("n")]), { from: 0, to: 4, keep: 4 }).tracks as unknown as { pads?: object }[]
    expect(lean.slice(1).map((t) => t.pads)).toEqual([pads, undefined])
  })
  it("lädt nur, was im Bereich zu hören ist oder eine Seitenkette auslöst", () => {
    const kette = { on: true, source: "c", pitch: null, amount_db: 12, attack_ms: 5, release_ms: 200 }
    const s = lied([spur("a", [clip("a1", 0), clip("a2", 4)], { sidechain: kette, slots: { A: clip("platz", 0) } }), spur("b", [clip("b", 0)], { mute: true }), spur("c", [clip("c", 0)], { mute: true })])
    const lean = leanSong(s, { from: 0, to: 4, keep: 4 }).tracks as unknown as { clips: { id: string }[]; slots?: object }[]
    expect(lean.map((t) => t.clips.map((c) => c.id))).toEqual([["a1"], [], ["c"]])
    expect(lean[0].slots).toBeUndefined()
  })
})

describe("Hochladen", () => {
  const sides = [Float32Array.from({ length: 50 }, (_, i) => i / 100), Float32Array.from({ length: 50 }, (_, i) => -i / 100)]
  const order = { frames: 50 } as ExportOrder
  let stop: AbortController, oben: number[], anteile: number[], convert: number
  const los = () => upload({ projectId: "p", order, sides, factor: 0.5, signal: stop.signal, onShare: (s) => anteile.push(s), onConvert: () => { convert++ } })
  beforeEach(() => {
    vi.useFakeTimers()
    stop = new AbortController(); oben = []; anteile = []; convert = 0
    for (const f of Object.values(api)) f.mockClear()
    api.createExport.mockResolvedValue({ export_id: "e", part_bytes: 128 })
    api.finishExport.mockReset().mockResolvedValue({ export_id: "e" })
    api.put.mockReset().mockImplementation(async (_p, _e, _n, data: Uint8Array) => { oben.push(...data); return new Response("{}") })
  })
  afterEach(() => { vi.useRealTimers() })

  it("Stücke der Reihe nach, zusammen genau der Klang", async () => {
    expect(await los()).toEqual({ export_id: "e" })
    expect(api.put.mock.calls.map((c) => [c[2], c[3].length])).toEqual([[0, 128], [1, 128], [2, 44]])
    expect(oben).toEqual([...pcm24(sides, 0, 50 * FRAME_BYTES, 0.5)])
    expect([anteile.at(-1), anteile.length, convert, api.deleteExport.mock.calls.length]).toEqual([1, 3, 1, 0])
  })
  it("wiederholt dasselbe Stück bis zu dreimal, danach ist Schluss und der Server räumt auf", async () => {
    api.put.mockRejectedValueOnce(new TypeError("Netz")).mockResolvedValueOnce(new Response("{}", { status: 503 })).mockRejectedValueOnce(new TypeError("Netz"))
    const fertig = los()
    await vi.runAllTimersAsync()
    await fertig
    expect(api.put.mock.calls.map((c) => c[2])).toEqual([0, 0, 0, 0, 1, 2])
    api.put.mockReset().mockRejectedValue(new TypeError("Netz"))
    const aus = expect(los()).rejects.toThrow("Netz")
    await vi.runAllTimersAsync()
    await aus
    expect([api.put.mock.calls.length, api.deleteExport.mock.calls]).toEqual([4, [["p", "e"]]])
  })
  it("lehnt der Server ab, wird nicht wiederholt", async () => {
    api.put.mockResolvedValue(new Response(JSON.stringify({ detail: { code: "export_quota" } }), { status: 413 }))
    await expect(los()).rejects.toMatchObject({ status: 413, code: "export_quota" })
    expect(api.put.mock.calls.length).toBe(1)
  })
  it("Abbruch, auch während des Umwandelns, löscht den Export", async () => {
    api.finishExport.mockReturnValue(new Promise(() => undefined))
    const aus = expect(los()).rejects.toMatchObject({ name: "AbortError" })
    await vi.runAllTimersAsync()
    stop.abort()
    await aus
    expect(api.deleteExport.mock.calls).toEqual([["p", "e"]])
  })
  it("reißt beim Umwandeln die Verbindung, fragt es erneut nach derselben Datei, auch über eine Stunde hinweg", async () => {
    let fragen = 0
    // Der Weg zum Server gibt jede Minute auf, die Umwandlung läuft weiter.
    api.finishExport.mockImplementation(() => new Promise((da, weg) => setTimeout(() => (++fragen > 60 ? da({ export_id: "e", bytes: 7 }) : weg(Object.assign(new Error("Zeit"), { status: 504 }))), 60_000)))
    const fertig = los()
    await vi.runAllTimersAsync()
    expect(await fertig).toEqual({ export_id: "e", bytes: 7 })
    expect([fragen, api.finishExport.mock.calls[0], api.deleteExport.mock.calls.length, api.exports.mock.calls.length]).toEqual([61, ["p", "e"], 0, 0])
  })
  it("bleibt die Verbindung weg, ist nach zwei Minuten Schluss, aber der Export bleibt auf dem Server", async () => {
    api.finishExport.mockRejectedValue(new TypeError("Netz"))
    const aus = expect(los()).rejects.toThrow("Netz"), seit = Date.now()
    await vi.runAllTimersAsync()
    await aus
    expect(Date.now() - seit).toBeGreaterThan(110_000); expect(Date.now() - seit).toBeLessThan(130_000)
    expect(api.deleteExport).not.toHaveBeenCalled()
  })
  it("scheitert das Umwandeln selbst, wird nicht wiederholt und aufgeräumt", async () => {
    api.finishExport.mockRejectedValue(Object.assign(new Error("kaputt"), { status: 500, code: "export_failed" }))
    await expect(los()).rejects.toMatchObject({ code: "export_failed" })
    expect([api.finishExport.mock.calls.length, api.deleteExport.mock.calls.length]).toEqual([1, 1])
  })
})
