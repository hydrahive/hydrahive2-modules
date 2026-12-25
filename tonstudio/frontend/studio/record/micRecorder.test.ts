// Mikrofon-Aufnahme mit echtem Transport, Band und Schnitt. Nachgebildet sind Motor, Uhr, Mikrofon und Server.
// Mit echtem Browser und künstlichem Mikrofon: tests/test_mic_browser.py.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ ticks: new Set<() => void>(), ctx: { currentTime: 0, state: "running" }, offen: 0, zu: 0, mithoeren: [] as boolean[], sperre: null as Promise<void> | null, motor: null as Promise<void> | null, reissen: (_: unknown) => undefined as void, laut: 0.5 }))
const api = vi.hoisted(() => ({
  saveSong: vi.fn(), getSong: vi.fn(), importSong: vi.fn(), createRecording: vi.fn(), finishRecording: vi.fn(), cancelRecording: vi.fn(), deleteExport: vi.fn(), part: vi.fn(),
}))
vi.mock("../../api", () => ({ tonstudioApi: api, putRecordingPart: api.part }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
vi.mock("../../engine/ticker", () => ({
  workerTicker: () => {
    let mine: (() => void) | null = null
    const stop = () => { if (mine) h.ticks.delete(mine); mine = null }
    return { start: (t: () => void) => { stop(); mine = t; h.ticks.add(t) }, stop, dispose: stop }
  },
}))
vi.mock("../../engine/click", () => ({
  Click: class { map = []; settings = { on: false, gainDb: 0, countInBars: 0 }; set(s: never) { this.settings = s } plan() {} stop() {} begin() {} countIn() {} dispose() {} },
}))
vi.mock("../../engine/engine", () => ({
  createEngine: async () => (await h.motor, { setTracks: async () => false, resetTrack() {}, tempo() {}, panic() {}, level: () => 0, input: () => ({}), dispose: async () => undefined, event() {}, noteOn() {}, noteOff() {} }),
}))
vi.mock("../../engine/clipTracks", () => ({ ClipTracks: class { read() { return [] } input() { return null } strip() { return null } duck() { return null } tap() { return null } level() {} dispose() {} } }))
vi.mock("../../engine/samples", async (original) => ({ ...(await original<object>()), decoder: () => async () => { throw new Error("kein Klang") } }))
vi.mock("../../engine/microphone", async (original) => ({
  ...(await original<object>()),
  openMicrophone: vi.fn(async (_s: unknown, signal?: AbortSignal) => {
    await h.sperre
    if (signal?.aborted) throw new Error("aborted")
    h.offen++
    const m = { channels: 1, latency: 0, closed: false, close: () => { if (!m.closed) h.zu++; m.closed = true }, onClose: () => () => undefined }
    return m
  }),
}))
vi.mock("../../engine/micInput", async () => {
  const { Tape } = await import("../../engine/tape")
  return {
    connectMicrophone: async (_c: unknown, mic: object) => ({
      mic, close: async () => undefined, level: () => 0, setMonitor: (on: boolean) => h.mithoeren.push(on),
      record() {
        const tape = new Tape(8000, 1), frame = Math.round(h.ctx.currentTime * 8000); let ende!: (e: unknown) => void
        const done = new Promise<unknown>((r) => { ende = r }); h.reissen = ende
        return { tape, done, finish: (until: number) => { tape.append({ n: 0, frame, sides: [new Float32Array(Math.round(until * 8000) - frame + 1).fill(h.laut)], peak: h.laut, holes: [] }); ende(null); return done } }
      },
    }),
  }
})

import { MicError } from "../../engine/micErrors"
import { openMicrophone } from "../../engine/microphone"
import type { Loop } from "../../engine/timeline"
import type { AudioTrack, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { startCapture, stopCapture, useCapture } from "../launchCapture"
import { close, play, seek, setClick, setLoop, stop, usePlayer } from "../player"
import { useStudio } from "../store"
import { startOn, stopAny } from "./anyRecording"
import { setMonitor, startMicRecording, startMicTest, stopMicTest } from "./micRecorder"
import { setMicSettings, useMic } from "./micState"
import { discardTake, retryTake } from "./micUploads"
import { startRecording } from "./recorder"
import { setRecordOptions, useRecorder } from "./recorderState"

const alt = { id: "alt", source_rel: "a.wav", t_start: 0, src_start: 0, src_end: 9, gain_db: 0, fade_in: 0, fade_out: 0 }
const basis = { gain_db: 0, pan: 0, mute: false, solo: false }
const lied = (id = "s1") => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {},
  tracks: [{ ...basis, id: "g", kind: "audio", name: "Gesang", clips: [alt] }, { ...basis, id: "m", kind: "midi", name: "Orgel", transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, parts: [] }],
}) as unknown as Song
const st = () => useStudio.getState(), mic = () => useMic.getState(), zustand = () => useRecorder.getState().state
const neue = () => (st().song!.tracks[0] as AudioTrack).clips.filter((c) => c.id !== "alt").map((c) => [c.source_rel, Math.round(c.t_start * 1000) / 1000, Math.round((c.src_end - c.src_start) * 1000) / 1000])
const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve() }
/** Lässt die Uhr laufen, wie im Browser mit Pausen für alles Aufgeschobene */
async function lauf(s: number) {
  const bis = h.ctx.currentTime + s
  while (h.ctx.currentTime < bis - 1e-9) {
    h.ctx.currentTime = Math.min(bis, h.ctx.currentTime + 0.025)
    for (const t of [...h.ticks]) t()
    await flush()
  }
}
async function auf(loop: Loop | null = null, id = "s1") { await st().adopt("p1", lied(id)); setLoop(loop) }
/** Nimmt ab dem Songanfang auf. Der Transport beginnt nach 0,1 s. */
async function aufnehmen(s: number, loop: Loop | null = null) { await auf(loop); await startMicRecording("g"); await lauf(s + 0.1); stopAny(); await flush() }

beforeEach(async () => {
  vi.stubGlobal("AudioContext", class { baseLatency = 0; sampleRate = 8000; destination = {}; get currentTime() { return h.ctx.currentTime } get state() { return h.ctx.state } async resume() {} async close() {} })
  stopAny(); stopMicTest(); stopCapture(); stop()
  await flush(); for (const j of mic().jobs) discardTake(j.id)
  vi.clearAllMocks(); let nr = 0
  api.saveSong.mockImplementation(async (_p: string, s: Song) => ({ ...s, version: s.version + 1 }))
  api.createRecording.mockReset().mockImplementation(async () => ({ recording_id: `r${++nr}`, part_bytes: 10_000 }))
  api.finishRecording.mockReset().mockImplementation(async (_p: string, id: string) => ({ source_rel: `tonstudio/recordings/${id}.flac`, name: "", duration: 1 }))
  api.cancelRecording.mockResolvedValue({}); api.part.mockReset().mockImplementation(async () => new Response("{}"))
  useStudio.setState({ status: "saved" }); await st().close(); close()
  useStudio.setState({ song: null, status: "saved", past: [], future: [] })
  h.ticks.clear(); Object.assign(h, { offen: 0, zu: 0, mithoeren: [], sperre: null, motor: null, laut: 0.5 }); h.ctx.currentTime = 0
  setClick({ on: false, gainDb: 0, countInBars: 0 }); setRecordOptions({ range: undefined, delayMs: 0 }); useMic.setState({ monitor: false, error: null, result: null })
  useEditNotice.setState({ error: null, hint: null })
})

describe("Aufnehmen vom Mikrofon", () => {
  it("liegt an der Songstelle, über dem alten Clip, als ein Schritt; Mikrofon zu, Wiedergabe läuft weiter", async () => {
    await aufnehmen(2)
    expect(neue()).toEqual([["tonstudio/recordings/r1.flac", 0, 2]]); expect((st().song!.tracks[0] as AudioTrack).clips[0]).toEqual(alt)
    expect([st().past.map((x) => x.label), zustand(), usePlayer.getState().state, h.offen, h.zu, mic().jobs]).toEqual([["record"], "off", "playing", 1, 1, []])
    expect(api.createRecording.mock.calls).toEqual([["p1", { name: "Gesang", channels: 1, sample_rate: 8000, frames: 16000 }]])
    expect(api.part.mock.calls.map((c) => [c[1], c[2], c[3].length])).toEqual([["r1", 0, 10_000], ["r1", 1, 10_000], ["r1", 2, 10_000], ["r1", 3, 10_000], ["r1", 4, 8_000]])
    expect(mic().result).toMatchObject({ place: "track", kept: [], missing: 0, clipped: false, ended: null })
    st().undo(); expect(neue()).toEqual([])
  })
  it("Vorzähler zählt nicht mit, Ausgleich verschiebt nur den Klang, Ein- und Ausstieg schneiden", async () => {
    setClick({ countInBars: 1 }); await auf(); await startMicRecording("g"); expect(zustand()).toBe("waiting"); await lauf(2.6); expect(zustand()).toBe("recording")
    await lauf(1.5); stopAny(); await flush(); expect(neue()).toEqual([["tonstudio/recordings/r1.flac", 0, 2]])
    stop(); setClick({ countInBars: 0 }); setRecordOptions({ delayMs: 100, range: { from: 480, to: 1440 } }); st().undo(); seek(0); await startMicRecording("g"); await lauf(2.1); stopAny(); await flush()
    expect(neue()).toEqual([["tonstudio/recordings/r2.flac", 0.5, 1]])
  })
  it("Loop: die letzte Runde liegt auf der Spur, frühere nennt das Ergebnis", async () => {
    await aufnehmen(2.5, { from: 0, to: 960 })
    expect(neue()).toEqual([["tonstudio/recordings/r3.flac", 0, 0.5]]); expect(mic().result).toMatchObject({ place: "track", kept: ["Gesang 1", "Gesang 2"] })
    expect([st().past.length, api.createRecording.mock.calls.map((c) => c[1].name)]).toEqual([1, ["Gesang 1", "Gesang 2", "Gesang 3"]])
  })
  it("Übersteuerung steht im Ergebnis, Aufnehmen im laufenden Song beginnt sofort", async () => {
    h.laut = 1; await auf(); await play(); await lauf(1.1); await startMicRecording("g"); expect(zustand()).toBe("recording"); await lauf(1); stopAny(); await flush()
    expect(neue()).toEqual([["tonstudio/recordings/r1.flac", 1, 1]]); expect(mic().result!.clipped).toBe(true)
  })
  it("Abbruch beim Erlauben und im Vorzähler: nichts entsteht, das Mikrofon ist zu", async () => {
    let erlauben!: () => void; h.sperre = new Promise((r) => { erlauben = r }); await auf()
    const start = startMicRecording("g"); stopAny(); erlauben(); await start; expect([zustand(), h.offen, usePlayer.getState().state]).toEqual(["off", 0, "stopped"])
    h.sperre = null; setClick({ countInBars: 1 }); await startMicRecording("g"); await lauf(0.5); stopAny(); await flush()
    expect([zustand(), h.offen, h.zu, usePlayer.getState().state, api.createRecording.mock.calls.length, mic().jobs, mic().error]).toEqual(["off", 1, 1, "stopped", 0, [], null])
  })
  it("Abbruch, während die Klänge noch laden: Das Mikrofon geht sofort zu, nicht erst danach", async () => {
    let geladen!: () => void; h.motor = new Promise((r) => { geladen = r }); await auf()
    const start = startMicRecording("g"); await flush(); expect([h.offen, h.zu]).toEqual([1, 0])
    stopAny(); await flush(); expect([h.offen, h.zu, zustand()]).toEqual([1, 1, "off"]); geladen(); await start; await flush(); expect(api.createRecording).not.toHaveBeenCalled()
  })
  it("im Vorzähler abgezogen: Der Grund steht da, hochgeladen wird nichts", async () => {
    setClick({ countInBars: 1 }); await auf(); await startMicRecording("g"); await lauf(0.5); h.reissen(new MicError("unplugged")); await flush()
    expect([zustand(), (mic().error as MicError).code, mic().jobs]).toEqual(["off", "unplugged", []]); expect(api.createRecording).not.toHaveBeenCalled()
  })
  it("Wiedergabe gestoppt, während der Browser noch fragt: Der Song läuft danach nicht von selbst los", async () => {
    let erlauben!: () => void; h.sperre = new Promise((r) => { erlauben = r }); await auf(); await play(); await lauf(0.5)
    const start = startMicRecording("g"); await flush(); stop(); expect(zustand()).toBe("off"); erlauben(); await start; await flush()
    expect([usePlayer.getState().state, h.offen]).toEqual(["stopped", 0])
  })
  it("Start vor dem Loop: Der Anlauf bleibt auf der Spur, dazu der letzte Durchlauf", async () => {
    await aufnehmen(3, { from: 960, to: 1920 })
    expect(neue().map((c) => c.slice(1)).sort()).toEqual([[0, 1], [1, 1]]); expect(mic().result).toMatchObject({ place: "track", kept: ["Gesang 2"] }); expect(st().past.length).toBe(1)
  })
  it("ein glattes Ergebnis verdrängt keine ungelesene Warnung", async () => {
    h.laut = 1; await aufnehmen(1); expect(mic().result!.clipped).toBe(true); const warnung = mic().result!
    h.laut = 0.5; stop(); seek(0); await startMicRecording("g"); useMic.setState({ result: warnung }); await lauf(1.1); stopAny(); await flush()
    expect([mic().result, mic().jobs]).toEqual([warnung, []])
  })
  it("Ablehnung nennt den Grund, danach geht es wieder", async () => {
    vi.mocked(openMicrophone).mockRejectedValueOnce(new MicError("not_allowed")); await auf(); await startMicRecording("g")
    expect([zustand(), (mic().error as MicError).code, usePlayer.getState().state]).toEqual(["off", "not_allowed", "stopped"])
    await startMicRecording("g"); await lauf(0.2); expect([zustand(), mic().error]).toEqual(["recording", null]); stopAny()
  })
  it("nach einer Ablehnung endet der laufende Song wieder von selbst", async () => {
    await auf(); await play(); await lauf(1); vi.mocked(openMicrophone).mockRejectedValueOnce(new MicError("not_allowed")); await startMicRecording("g")
    expect([zustand(), usePlayer.getState().state]).toEqual(["off", "playing"]); await lauf(9); expect(usePlayer.getState().state).toBe("stopped")
  })
  it("nie zugleich mit Noten oder Mitschnitt, der Knopf richtet sich nach der Spur", async () => {
    await auf(); await startMicRecording("g"); await startRecording("m"); startCapture()
    expect([useRecorder.getState().trackId, useCapture.getState().running, useEditNotice.getState().hint]).toEqual(["g", false, "live_record"]); stopAny(); stop()
    startCapture(); await startMicRecording("g"); expect([zustand(), h.offen]).toEqual(["off", 1]); stopCapture()
    await startOn(st().song!.tracks[1]); expect([useRecorder.getState().source, useRecorder.getState().trackId]).toEqual(["midi", "m"]); await startMicRecording("g"); expect(h.offen).toBe(1); stopAny()
  })
})

describe("Nichts Gesungenes geht verloren", () => {
  it("Server lehnt ab: Das Band bleibt, noch einmal versuchen lädt nur, was fehlt", async () => {
    api.part.mockImplementation(async (_p, id: string) => (id === "r2" ? new Response(JSON.stringify({ detail: { code: "disk_full" } }), { status: 507 }) : new Response("{}")))
    await aufnehmen(1.5, { from: 0, to: 960 })
    expect(mic().jobs).toMatchObject([{ state: "failed", trackName: "Gesang", error: { code: "disk_full" } }]); expect([neue(), st().past, api.cancelRecording.mock.calls]).toEqual([[], [], [["p1", "r2"]]])
    retryTake(mic().jobs[0].id); await flush()
    expect([mic().jobs, neue()]).toEqual([[], [["tonstudio/recordings/r3.flac", 0, 0.5]]]); expect(api.createRecording.mock.calls.map((c) => c[1].name)).toEqual(["Gesang 1", "Gesang 2", "Gesang 2"])
  })
  it("Verwerfen vergisst das Band, der Song bleibt", async () => {
    api.createRecording.mockRejectedValue(Object.assign(new Error("voll"), { status: 409, code: "recordings_full" })); await aufnehmen(1)
    discardTake(mic().jobs[0].id); expect([mic().jobs, neue(), mic().result]).toEqual([[], [], null])
  })
  it("anderer Song während des Hochladens: nur in der Bibliothek des alten Projekts", async () => {
    let weiter!: () => void; api.finishRecording.mockImplementation(() => new Promise((r) => { weiter = () => r({ source_rel: "x.flac", name: "", duration: 1 }) }))
    await aufnehmen(1); await st().adopt("p2", lied("s2")); weiter(); await flush()
    expect(neue()).toEqual([]); expect(st().past).toEqual([]); expect(api.finishRecording.mock.calls).toEqual([["p1", "r1"]]); expect(mic().result).toMatchObject({ place: "library", kept: ["Gesang"] })
  })
  it("Songwechsel und Schließen beenden eine laufende Aufnahme, sie wird trotzdem hochgeladen", async () => {
    await auf(); await startMicRecording("g"); await lauf(1.1); await st().adopt("p2", lied("s2")); await flush()
    expect([zustand(), api.createRecording.mock.calls[0][0], h.zu]).toEqual(["off", "p1", 1]); expect(neue()).toEqual([])
  })
})

it("Testen öffnet und schließt das Mikrofon, Mithören wirkt sofort und wird nicht gemerkt", async () => {
  await auf(); await startMicTest(); expect([mic().testing, h.offen]).toEqual([true, 1]); setMonitor(true); stopMicTest(); await flush()
  expect([mic().testing, h.zu, h.mithoeren]).toEqual([false, 1, [false, true]])
  const gemerkt = new Map<string, string>(); vi.stubGlobal("localStorage", { getItem: (k: string) => gemerkt.get(k) ?? null, setItem: (k: string, v: string) => gemerkt.set(k, v) })
  setMicSettings({ stereo: true, deviceId: "usb" }); expect(JSON.parse(gemerkt.get("tonstudio-mic")!)).toEqual({ stereo: true, deviceId: "usb", echoCancellation: false, noiseSuppression: false, autoGainControl: false })
  setMicSettings({ stereo: false, deviceId: undefined }); vi.unstubAllGlobals()
})
