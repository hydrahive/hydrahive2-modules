// Klick und Vorzählen am Transport, mit nachgebildeten Audio-Knoten: Was wird wann geplant, was abgesagt?
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Song } from "../types"
import { Transport } from "./transport"
import type { StudioEngine } from "./types"

const clockwork = vi.hoisted(() => ({ tick: () => undefined as void }))
vi.mock("./ticker", () => ({
  workerTicker: () => ({
    start: (t: () => void) => { clockwork.tick = t },
    stop: () => { clockwork.tick = () => undefined },
    dispose: () => undefined,
  }),
}))

let ctx: { currentTime: number; destination: string }
let clicks: { at: number; accent: boolean }[]
let targets: unknown[]

beforeEach(() => {
  ctx = { currentTime: 0, destination: "Ausgang" }
  clicks = []
  targets = []
  const param = { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() }
  vi.stubGlobal("GainNode", class { gain = param; connect(x: unknown) { targets.push(x); return x } disconnect() {} })
  vi.stubGlobal("OscillatorNode", class {
    click: { at: number; accent: boolean }
    constructor(_: unknown, o: { frequency: number }) { this.click = { at: 0, accent: o.frequency === 2000 } }
    connect(x: unknown) { return x }
    start(at: number) { this.click.at = at; clicks.push(this.click) }
    stop(at?: number) { if (at === undefined) clicks = clicks.filter((c) => c !== this.click) }
  })
})
afterEach(() => { vi.unstubAllGlobals(); clockwork.tick = () => undefined })

const LIED = {
  id: "s", tempo_map: [{ tick: 0, bpm: 120 }, { tick: 3360, bpm: 60 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 1920, num: 3, den: 4 }],
  tracks: [{
    id: "a", kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
    parts: [{ id: "b", pattern_id: "p", tick_start: 0, length: 9600, offset: 0, mute: false }],
  }],
  patterns: { p: { grid: { steps: 16, swing: 0 }, name: "", kind: "notes", length: 9600, events: [], notes: Array.from({ length: 20 }, (_, i) => [i * 480, 100, 60, 100]) } },
} as unknown as Song

function setup(settings = { on: true, gainDb: 0, countInBars: 0 as 0 | 1 | 2 }) {
  const notes: number[] = []
  const engine = {
    setTracks: async () => false, noteOn: (_t: string, _p: number, _v: number, at: number) => notes.push(at),
    noteOff: () => undefined, event: () => undefined, resetTrack: () => undefined, tempo: () => undefined, panic: () => undefined,
  } as unknown as StudioEngine
  const t = new Transport(ctx as unknown as BaseAudioContext, engine)
  const log: string[] = []
  t.subscribe((e) => log.push(e.type === "state" ? e.state : e.type))
  t.setClick(settings)
  t.setSong(LIED)
  return { t, notes, log, settings }
}
function runTo(time: number) {
  while (ctx.currentTime < time - 1e-9) { ctx.currentTime += 0.025; clockwork.tick() }
}
/** Zeiten in ms, betonte mit Ausrufezeichen */
const text = () => clicks.map((c) => `${Math.round(c.at * 1000)}${c.accent ? "!" : ""}`).join(" ")

describe("Klick", () => {
  it("liegt auf den Noten und folgt Takt- und Tempowechsel", async () => {
    const { t, notes } = setup()
    await t.play(0)
    runTo(6.5)
    expect(text()).toBe("100! 600 1100 1600 2100! 2600 3100 3600! 4600 5600 6600!")
    clicks.forEach((c, i) => expect(c.at).toBeCloseTo(notes[i], 9))
    expect(targets).toContain("Ausgang")
  })
  it("liegt auch auf einer Tempo-Rampe auf den Noten, und eine im Lauf gesetzte Rampe wirkt sofort", async () => {
    const { t, notes } = setup()
    const map = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 120 }, { tick: 2880, bpm: 60 }]
    t.setSong({ ...LIED, tempo_map: map })
    await t.play(0)
    runTo(0.5)
    t.setSong({ ...LIED, tempo_map: [map[0], { ...map[1], ramp: true }, map[2]] })
    runTo(6)
    // Auf der Rampe vergehen bis zum k-ten Viertel 60 / 15 · ln(120 / (120 - 15k)) Sekunden
    const soll = [0.1, 0.6, ...[0, 1, 2, 3, 4].map((k) => 1.1 + 4 * Math.log(120 / (120 - 15 * k))), 1.1 + 4 * Math.LN2 + 1]
    soll.forEach((s, i) => {
      expect(clicks[i].at).toBeCloseTo(s, 9)
      expect(notes[i]).toBeCloseTo(s, 9)
    })
  })
  it("zählt im Tempo der Startstelle vor, auch mitten auf einer Rampe", async () => {
    const { t } = setup({ on: false, gainDb: 0, countInBars: 1 })
    t.setSong({ ...LIED, signature_map: [{ tick: 0, num: 4, den: 4 }], tempo_map: [{ tick: 0, bpm: 60, ramp: true }, { tick: 3840, bpm: 180 }] })
    await t.play(1920)                       // dort 120 BPM
    expect(clicks).toHaveLength(4)
    for (let i = 1; i < 4; i++) expect(clicks[i].at - clicks[i - 1].at).toBeCloseTo(0.5, 3)
  })
  it("folgt dem Loop über den Taktstrich, ohne doppelten oder fehlenden Schlag", async () => {
    const { t } = setup()
    t.setLoop({ from: 960, to: 2400 })
    await t.play(960)
    runTo(4)
    expect(text()).toBe("100 600 1100! 1600 2100 2600! 3100 3600 4100!")
  })
  it("springt mit und lässt an der alten Stelle keinen geplanten Schlag zurück", async () => {
    const { t } = setup()
    await t.play(0)
    runTo(0.5)
    expect(text()).toBe("100! 600")
    t.seek(1920)
    runTo(1.4)
    const first = clicks[1].at
    expect(first).toBeGreaterThan(0.6)
    expect(clicks.slice(1).map((c) => c.accent)).toEqual([true, false])
  })
  it("lässt sich im Lauf aus- und einschalten, auch mitten in der Vorausschau", async () => {
    const { t, settings } = setup()
    await t.play(0)
    runTo(0.5)
    t.setClick({ ...settings, on: false })
    runTo(1.0)
    expect(text()).toBe("100!")
    t.setClick(settings)
    expect(text()).toBe("100! 1100")
    t.setClick({ ...settings, gainDb: -6 })
    runTo(1.7)
    expect(text()).toBe("100! 1100 1600")
  })
  it("nach Stopp und am Songende kommt keiner mehr", async () => {
    const { t, settings } = setup()
    await t.play(0)
    runTo(0.5)
    t.stop()
    t.setClick({ ...settings, on: false })
    t.setClick(settings)
    runTo(2)
    expect(text()).toBe("100!")
    clicks = []
    await t.play(9120)
    runTo(5)
    expect(clicks).toHaveLength(1)
    expect(t.state()).toBe("stopped")
  })
})

describe("Vorzähler", () => {
  it("zählt auch bei ausgeschaltetem Klick, dann beginnt der Song", async () => {
    const { t, notes, log } = setup({ on: false, gainDb: 0, countInBars: 1 })
    await t.play(960)
    expect([t.state(), t.position()]).toEqual(["counting", 960])
    runTo(2)
    expect([t.state(), t.position(), notes.length]).toEqual(["counting", 960, 1])
    runTo(3)
    expect(text()).toBe("100 600 1100! 1600")
    expect(notes[0]).toBeCloseTo(2.1, 9)
    expect(t.position()).toBeCloseTo(960 + 0.9 * 960, 3)
    expect(log).toEqual(["counting", "playing"])
  })
  it("nimmt Takt und Tempo der Startstelle, danach klickt der Song weiter", async () => {
    const { t } = setup({ on: true, gainDb: 0, countInBars: 2 })
    await t.play(3360)
    runTo(8)
    expect(text()).toBe("100! 1100 2100 3100! 4100 5100 6100! 7100 8100")
  })
  it("beginnt der Start zwischen zwei Schlägen, zählt es auf dem Raster", async () => {
    const { t, notes } = setup({ on: true, gainDb: 0, countInBars: 1 })
    await t.play(600)
    runTo(3)
    expect(text()).toBe("475 975 1475! 1975 2475 2975")
    expect(notes[0]).toBeCloseTo(2.475, 9)
  })
  it("Stopp beim Zählen bricht ab, die Position bleibt an der Startstelle", async () => {
    const { t, notes, log } = setup({ on: true, gainDb: 0, countInBars: 2 })
    await t.play(960)
    runTo(1)
    t.stop()
    expect([t.state(), t.position()]).toEqual(["stopped", 960])
    runTo(6)
    expect(text()).toBe("100 600")
    expect([notes, log]).toEqual([[], ["counting", "stopped"]])
  })
  it("Springen und Loop-Durchgänge zählen nicht neu vor", async () => {
    const { t, log } = setup({ on: false, gainDb: 0, countInBars: 1 })
    t.setLoop({ from: 0, to: 960 })
    await t.play(0)
    runTo(5)
    t.seek(480)
    runTo(7)
    expect(text()).toBe("100! 600 1100 1600")
    expect(log).toEqual(["counting", "playing"])
  })
  it("Springen beim Zählen: Es zählt zu Ende, dann beginnt die neue Stelle", async () => {
    const { t, notes, log } = setup({ on: true, gainDb: 0, countInBars: 1 })
    await t.play(0)
    runTo(1)
    t.seek(1920)
    expect([t.state(), t.position()]).toEqual(["counting", 1920])
    runTo(3)
    expect(text()).toBe("100! 600 1100 1600 2100! 2600 3100")
    expect(notes[0]).toBeCloseTo(2.1, 9)
    expect(log).toEqual(["counting", "playing"])
  })
  it("neuer Start beim Zählen beginnt sofort, wenn das Vorzählen inzwischen aus ist", async () => {
    const { t, notes, settings } = setup({ on: false, gainDb: 0, countInBars: 2 })
    await t.play(0)
    runTo(1)
    t.setClick({ ...settings, countInBars: 0 })
    await t.play(0)
    expect(t.state()).toBe("playing")
    runTo(1.2)
    expect(notes[0]).toBeCloseTo(1.1, 9)
    expect(text()).toBe("100! 600")
  })
})
