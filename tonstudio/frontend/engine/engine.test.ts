// Verhalten des Motors, während Klangbänke laden oder fehlen. Bibliothek und Audio-Knoten sind nachgebildet,
// den Klang selbst misst tests/test_engine_browser.py.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEngine } from "./engine"
import type { EngineTrack, LoadBank } from "./types"

const programme: [number, number][] = []

class FakeSynth {
  isReady = Promise.resolve()
  currentTime = 0
  midiChannels = Array.from({ length: 16 }, () => ({ setDrums: () => undefined }))
  soundBankManager = { addSoundBank: async () => undefined, deleteSoundBank: async () => undefined }
  setSystemParameter() {}
  controllerChange() {}
  connectChannel() {}
  disconnectChannel() {}
  destroy() {}
  programChange(channel: number, program: number) { programme.push([channel, program]) }
}
vi.mock("./library", () => ({
  addWorklet: async () => undefined,
  loadLibrary: async () => ({ lib: { WorkletSynthesizer: FakeSynth }, core: {} }),
}))

class Param {
  value: number
  constructor(value = 0) { this.value = value }
  cancelScheduledValues() {}
  setValueAtTime(v: number) { this.value = v }
  linearRampToValueAtTime(v: number) { this.value = v }
}
/** Alle angelegten Lautstärke-Knoten: erst der Ausgang des Motors, dann je Spur Lautstärke und Stumm/Solo. */
let gains: Node[] = []
class Node {
  gain: Param
  pan: Param
  constructor(_ctx: unknown, o: { gain?: number; pan?: number } = {}) {
    this.gain = new Param(o.gain ?? 1)
    this.pan = new Param(o.pan)
  }
  connect<T>(target: T): T { return target }
  disconnect() {}
}
class Gain extends Node {
  constructor(ctx: unknown, o?: { gain?: number }) { super(ctx, o); gains.push(this) }
}

const track = (id: string, more: Partial<EngineTrack> = {}): EngineTrack => ({
  id, soundfont: "builtin", program: 0, bank: 0, drums: false, gainDb: 0, pan: 0, mute: false, solo: false, ...more })
const nie = new Promise<ArrayBuffer>(() => undefined)
const motor = (load: LoadBank) =>
  createEngine({ state: "running", currentTime: 0, destination: {} } as unknown as AudioContext, load)
const kurz = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  gains = []
  programme.length = 0
  vi.stubGlobal("GainNode", Gain)
  for (const name of ["StereoPannerNode", "ChannelSplitterNode", "AnalyserNode"]) vi.stubGlobal(name, Node)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe("Motor, während eine Klangbank lädt", () => {
  it("Stumm und Lautstärke wirken sofort, der ältere Stand nimmt sie nicht zurück", async () => {
    let fertig = (_: ArrayBuffer) => {}
    const langsam = new Promise<ArrayBuffer>((r) => { fertig = r })
    const e = await motor((id) => (id === "neu" ? langsam : Promise.resolve(new ArrayBuffer(8))))
    await e.setTracks([track("a")])
    const [, laut, offen] = gains
    const erster = e.setTracks([track("a"), track("b", { soundfont: "neu" })])
    await kurz()
    const zweiter = e.setTracks([track("a", { mute: true, gainDb: -60 }), track("b", { soundfont: "neu", mute: true })])
    expect([laut.gain.value, offen.gain.value]).toEqual([0, 0])
    fertig(new ArrayBuffer(8))
    await erster
    expect([laut.gain.value, offen.gain.value]).toEqual([0, 0])
    expect(gains[4].gain.value, "b entsteht schon stumm").toBe(0)
    await zweiter
  })

  it("eine inzwischen gelöschte Spur entsteht nicht mehr", async () => {
    let fertig = (_: ArrayBuffer) => {}
    const langsam = new Promise<ArrayBuffer>((r) => { fertig = r })
    const e = await motor((id) => (id === "neu" ? langsam : Promise.resolve(new ArrayBuffer(8))))
    await e.setTracks([track("a")])
    const beide = [e.setTracks([track("a"), track("b", { soundfont: "neu" })]), e.setTracks([track("a")])]
    await kurz()
    fertig(new ArrayBuffer(8))
    await Promise.all(beide)
    expect(gains).toHaveLength(3)
  })

  it("dispose wartet nicht auf den Download und lädt nichts nach", async () => {
    const load = vi.fn((_: string) => nie)
    const e = await motor(load)
    const laden = e.setTracks([track("a", { soundfont: "eigen" }), track("b", { soundfont: "zweite" })])
    await kurz()
    const ende = await Promise.race([e.dispose().then(() => "fertig"), new Promise((r) => setTimeout(r, 300, "hängt"))])
    expect(ende).toBe("fertig")
    await laden
    expect(load.mock.calls).toEqual([["eigen"]])
  })
})

describe("Motor mit fehlender Klangbank", () => {
  it("eine reine Lautstärke-Änderung fasst kein Instrument an und lädt nicht jedes Mal neu", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    let da = false
    const load = vi.fn(async (id: string) => {
      if (id === "fehlt" && !da) throw new Error("404")
      return new ArrayBuffer(8)
    })
    const e = await motor(load)
    const stand = (gainDb: number) => e.setTracks([track("a", { gainDb }), track("b", { soundfont: "fehlt" })])
    const fehler = expect.objectContaining({ code: "soundfont_unavailable" })
    await expect(stand(0)).rejects.toEqual(fehler)
    const versuche = load.mock.calls.length
    programme.length = 0
    await expect(stand(-3)).rejects.toEqual(fehler)
    expect(programme).toEqual([])
    expect(load).toHaveBeenCalledTimes(versuche)
    // nach kurzer Pause ein neuer Versuch, etwa nach einem Netzfehler
    da = true
    vi.setSystemTime(Date.now() + 6000)
    await stand(-4)
    expect(load).toHaveBeenCalledTimes(versuche + 1)
    expect(programme).toHaveLength(2)
  })
})
