// Verhalten des Motors, während Klangbänke laden oder fehlen. Bibliothek und Audio-Knoten sind nachgebildet,
// den Klang selbst misst tests/test_engine_browser.py.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEngine } from "./engine"
import { SynthInstance } from "./instance"
import type { SpessaCore, SpessaLib } from "./library"
import type { EngineTrack, LoadBank } from "./types"

const programme: [number, number][] = []

/** Greift in die nachgebildete Bibliothek ein: Start des Worklets, Hinzufügen einer Bank, letzter Synth */
const eingriff: { bereit?: Promise<void>; bank?: (id: string) => Promise<void>; synth?: FakeSynth } = {}
class FakeSynth {
  isReady: Promise<unknown>
  currentTime = 0
  voiceCount = 0
  abbrechen = (_: Error) => {}
  midiChannels = Array.from({ length: 16 }, () => ({ setDrums: () => undefined }))
  soundBankManager = { addSoundBank: async (_: unknown, id: string) => eingriff.bank?.(id), deleteSoundBank: async () => undefined }
  constructor() {
    const ende = new Promise<void>((_, reject) => { this.abbrechen = reject })
    ende.catch(() => undefined)
    this.isReady = Promise.race([eingriff.bereit ?? Promise.resolve(), ende])
    eingriff.synth = this
  }
  setSystemParameter() {}
  controllerChange() {}
  connectChannel() {}
  disconnectChannel() {}
  /** Wie die Bibliothek: Offene Anfragen schlagen fehl */
  destroy() { this.abbrechen(new Error("The synthesizer has been destroyed.")) }
  noteOn() {}
  programChange(channel: number, program: number) { programme.push([channel, program]) }
}
class FakeSequencer {
  externalMIDIPlayback = false
  eventHandler = { addEvent: () => undefined }
}
vi.mock("./library", () => ({
  addWorklet: async () => undefined,
  loadLibrary: async () => ({ lib: { WorkletSynthesizer: FakeSynth, Sequencer: FakeSequencer }, core: {} }),
}))

class Param {
  value: number
  constructor(value = 0) { this.value = value }
  cancelScheduledValues() {}
  setValueAtTime(v: number) { this.value = v }
  linearRampToValueAtTime(v: number) { this.value = v }
}
/** Alle angelegten Lautstärke-Knoten: erst der Ausgang, dann je Kanalzug (Summe, Spuren) Lautstärke, Anfang und Ende der Effekte, Stumm/Solo und Verbindung. */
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
  eingriff.bereit = eingriff.bank = eingriff.synth = undefined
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
    const [laut, offen] = [gains[8], gains[13]]
    const erster = e.setTracks([track("a"), track("b", { soundfont: "neu" })])
    await kurz()
    const zweiter = e.setTracks([track("a", { mute: true, gainDb: -60 }), track("b", { soundfont: "neu", mute: true })])
    expect([laut.gain.value, offen.gain.value]).toEqual([0, 0])
    fertig(new ArrayBuffer(8))
    await erster
    expect([laut.gain.value, offen.gain.value]).toEqual([0, 0])
    expect(gains[20].gain.value, "b entsteht schon stumm").toBe(0)
    await zweiter
  })

  it("eine inzwischen gelöschte Spur entsteht nicht mehr", async () => {
    let fertig = (_: ArrayBuffer) => {}
    const langsam = new Promise<ArrayBuffer>((r) => { fertig = r })
    const e = await motor((id) => (id === "neu" ? langsam : Promise.resolve(new ArrayBuffer(8))))
    await e.setTracks([track("a")])
    const beide = [e.setTracks([track("a"), track("b", { soundfont: "neu" })])]
    await kurz()                            // der erste Aufruf lädt schon, sonst würde er nur übersprungen
    beide.push(e.setTracks([track("a")]))
    fertig(new ArrayBuffer(8))
    await Promise.all(beide)
    expect(gains).toHaveLength(15)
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

describe("Motor: Instrumente, wenn eine Klangbank die Kanäle zurücksetzt", () => {
  const sofort: LoadBank = async () => new ArrayBuffer(8)

  it("Grundstellung bringt das Instrument mit, auch während der Worklet eine neue Bank liest", async () => {
    let fertig = () => {}
    const e = await motor(sofort)
    await e.setTracks([track("a", { program: 16 })])
    eingriff.bank = () => new Promise((r) => { fertig = r })
    const laden = e.setTracks([track("a", { program: 16 }), track("b", { soundfont: "neu" })])
    await kurz()
    programme.length = 0
    e.resetTrack("a", 1)
    expect(programme).toEqual([[0, 16]])
    fertig()
    await laden
  })

  it("setzt die Instrumente gleich nach jeder Bank neu, nicht erst nach der letzten", async () => {
    const e = await motor((id) => (id === "zweite" ? nie : sofort(id)))
    await e.setTracks([track("a", { program: 16 })])
    programme.length = 0
    void e.setTracks([track("a", { program: 16 }), track("b", { soundfont: "erste" }), track("c", { soundfont: "zweite" })])
    await kurz()
    expect(programme).toEqual([[0, 16]])
  })

  it("setTracks meldet, ob die Regler neu zu senden sind", async () => {
    const e = await motor(sofort)
    const a = track("a", { program: 16 })
    expect(await e.setTracks([a]), "erstes Instrument").toBe(true)
    expect(await e.setTracks([{ ...a, gainDb: -6 }]), "nur Lautstärke").toBe(false)
    expect(await e.setTracks([{ ...a, program: 17 }]), "anderes Instrument").toBe(true)
    const b = track("b", { soundfont: "neu" })
    expect(await e.setTracks([{ ...a, program: 17 }, b])).toBe(true)
  })

  it("setTracks meldet auch eine neue Bank, die kein Instrument ändert", async () => {
    const e = await motor(sofort), a = track("a"), b = track("b", { soundfont: "neu" })
    await e.setTracks([a])
    const laden = e.setTracks([a, b])
    // b verschwindet, während die Bank lädt: Kein Instrument ändert sich, zurückgesetzt hat sie trotzdem alles
    let fertig = () => {}
    eingriff.bank = () => new Promise((r) => { fertig = r })
    await kurz()
    void e.setTracks([a])
    fertig()
    expect(await laden).toBe(true)
  })

  it("setTracks meldet die neue Bank auch, wenn ein neuerer Stand das Entpacken übernimmt", async () => {
    const e = await motor(sofort), a = track("a")
    await e.setTracks([a])
    let fertig = () => {}
    eingriff.bank = () => new Promise((r) => { fertig = r })
    const laden = e.setTracks([a, track("b", { soundfont: "neu" })],
      ["a", "b"].map((trackId) => ({ trackId, events: [{ time: 0, type: "on", pitch: 60, velocity: 100 }] })))
    await kurz()
    const danach = e.setTracks([a])
    fertig()
    expect([await laden, await danach]).toEqual([true, false])
  })

  it("eine kaputte Bank setzt nichts zurück und fasst kein Instrument an", async () => {
    const e = await motor(sofort)
    await e.setTracks([track("a", { program: 16 }), track("b")])
    eingriff.bank = async () => { throw new Error("kaputt") }
    programme.length = 0
    await expect(e.setTracks([track("a", { program: 16 }), track("b", { soundfont: "kaputt" })])).rejects.toMatchObject({ code: "soundfont_unavailable" })
    expect(programme).toEqual([])
  })

  it("reset gilt nur, wenn die Kanäle wirklich zurückgesetzt wurden", async () => {
    const lib = { WorkletSynthesizer: FakeSynth } as unknown as SpessaLib
    const synth = new SynthInstance({} as BaseAudioContext as AudioContext, { lib, core: {} as SpessaCore })
    expect(await synth.loadBanks(["builtin"], sofort)).toEqual({ failed: null, reset: true })
    expect(await synth.loadBanks(["builtin"], sofort)).toEqual({ failed: null, reset: false })
    eingriff.bank = async () => { throw new Error("kaputt") }
    expect(await synth.loadBanks(["builtin", "kaputt"], sofort)).toMatchObject({ failed: { code: "soundfont_unavailable" }, reset: false })
    // Alle Plätze belegt: Hier wurde vorher eine Bank entfernt, und das setzt zurück
    eingriff.bank = undefined
    await synth.loadBanks(Array.from({ length: 16 }, (_, i) => `bank${i}`), sofort)
    eingriff.bank = async () => { throw new Error("kaputt") }
    expect(await synth.loadBanks(["bank16"], sofort)).toMatchObject({ failed: { code: "soundfont_unavailable" }, reset: true })
  })

  it("setzt die Instrumente auch nach dem Entfernen einer Bank neu, selbst wenn die neue dann kaputt ist", async () => {
    const e = await motor(sofort)
    const orgel = track("a", { program: 16 })
    // Alle 16 Plätze für eigene Bänke belegen, dann eine weitere verlangen
    for (let i = 0; i < 16; i++) await e.setTracks([orgel, track("b", { soundfont: `bank${i}` })])
    eingriff.bank = async () => { throw new Error("kaputt") }
    programme.length = 0
    await expect(e.setTracks([orgel, track("b", { soundfont: "bank16" })])).rejects.toMatchObject({ code: "soundfont_unavailable" })
    expect(programme).toContainEqual([0, 16])
  })
})

describe("Motor: Warteschlange und Aufräumen", () => {
  it("eine gelöschte Spur ist sofort weg, auch während eine Klangbank lädt", async () => {
    const e = await motor((id) => (id === "neu" ? nie : Promise.resolve(new ArrayBuffer(8))))
    await e.setTracks([track("a"), track("b")])
    void e.setTracks([track("a"), track("b"), track("c", { soundfont: "neu" })])
    await kurz()
    const noteOn = vi.spyOn(eingriff.synth!, "noteOn")
    void e.setTracks([track("a")])
    e.noteOn("b", 60, 100)
    expect(noteOn).not.toHaveBeenCalled()
    e.noteOn("a", 60, 100)
    expect(noteOn).toHaveBeenCalledTimes(1)
  })

  it("überholte Aufrufe laden nichts", async () => {
    const load = vi.fn(async (_: string) => new ArrayBuffer(8))
    const e = await motor(load)
    const erster = e.setTracks([track("a", { soundfont: "alt" })])
    await e.setTracks([track("a", { soundfont: "neu" })])
    expect(await erster).toBe(false)
    expect(load.mock.calls).toEqual([["neu"]])
  })

  it("dispose, während der Worklet noch startet, lässt setTracks ohne Fehler enden", async () => {
    eingriff.bereit = new Promise(() => undefined)
    const e = await motor(async () => new ArrayBuffer(8))
    const laden = e.setTracks([track("a")])
    await kurz()
    await e.dispose()
    expect(await laden).toBe(false)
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
    expect(new Set(programme.map(([channel]) => channel)), "beide Kanäle, die neue Bank hat sie zurückgesetzt").toEqual(new Set([0, 1]))
  })
})
