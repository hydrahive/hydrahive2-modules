// Effekte, Hall und Echo ohne Browser: reine Rechnung und wann Bausteine entstehen. Den Klang misst tests/test_effects_browser.py.
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULTS, RETURN_DEFAULTS } from "../edit/effectModel"
import type { Song } from "../types"
import { Echo, echoSeconds, echoTail } from "./echo"
import { EffectChain } from "./effectChain"
import { room } from "./reverb"
import { planTempo, quarterAt, Returns, tailSeconds } from "./returns"

const gebaut: string[] = []
class Param { value = 0; cancelScheduledValues() {} setValueAtTime(v: number) { this.value = v } linearRampToValueAtTime(v: number) { this.value = v } }
const baustein = (name: string) => class {
  gain = new Param(); frequency = new Param(); Q = new Param(); delayTime = new Param(); ziele = new Set<unknown>()
  constructor() { gebaut.push(name) }
  connect(z: unknown) { this.ziele.add(z); return z } disconnect(z?: unknown) { if (z) this.ziele.delete(z); else this.ziele.clear() }
  start() {} stop() {}
}
beforeEach(() => {
  vi.useFakeTimers(); gebaut.length = 0
  for (const n of ["GainNode", "BiquadFilterNode", "DelayNode", "ChannelSplitterNode", "ChannelMergerNode", "OscillatorNode", "ConvolverNode"]) vi.stubGlobal(n, baustein(n))
})
const ctx = { currentTime: 0, sampleRate: 1000, createBuffer: () => ({ copyToChannel() {} }) } as unknown as BaseAudioContext
const ziel = {} as AudioNode
const an = (freq: number, type: "lowpass" | "highpass" = "lowpass") => ({ filter: { ...DEFAULTS.filter, on: true, freq, type } })

describe("Kette", () => {
  it("aus kostet nichts, neue Werte bauen nichts neu, eine andere Art schon; danach hängt nur noch eine Kette", () => {
    const k = new EffectChain(ctx, ziel, { filter: { ...DEFAULTS.filter, freq: 300 } }); expect(gebaut).toEqual(["GainNode", "GainNode"])
    const filter = () => gebaut.filter((x) => x === "BiquadFilterNode").length
    k.set(an(300)); expect(filter()).toBe(1); k.set(an(900)); expect(filter()).toBe(1); k.set(an(900, "highpass")); expect(filter()).toBe(2)
    const eingang = k.input as unknown as { ziele: Set<unknown> }
    expect(eingang.ziele.size).toBe(3); vi.runAllTimers(); expect(eingang.ziele.size).toBe(1)
    k.set(undefined); k.dispose(); expect([eingang.ziele.size, vi.getTimerCount()]).toEqual([0, 0])
  })
})
describe("Hall und Echo", () => {
  const werte = { ...RETURN_DEFAULTS.echo, note: "1/4" as const, feedback: 0.5 }, gebautes = () => gebaut.filter((x) => x === "ChannelMergerNode").length
  it("Temposprünge beim Rendern: Verklungene Echos spielen wieder, es werden nie mehr als neun, auch nach 300 Wechseln", () => {
    const offline = { ...ctx, startRendering() {} } as unknown as BaseAudioContext
    const e = new Echo(offline, new GainNode(ctx), werte, 0.5)
    for (let i = 1; i <= 300; i++) e.tempo(i % 2 ? 0.25 : 0.5, i * 7)
    expect(gebautes()).toBe(2)
    for (let i = 1; i <= 300; i++) e.tempo(i % 2 ? 0.25 : 0.5, 3000 + i / 10)
    expect(gebautes()).toBe(9); e.dispose()
  })
  it("oft umgeschaltetes Ping-Pong: höchstens acht klingen aus, danach ist alles aufgeräumt", () => {
    const e = new Echo(ctx, new GainNode(ctx), werte, 0.5), eingang = e.input as unknown as { ziele: Set<unknown> }
    for (let i = 0; i < 40; i++) { e.set({ ...werte, ping_pong: i % 2 === 0 }); vi.advanceTimersByTime(150); expect(eingang.ziele.size).toBeLessThanOrEqual(10) }
    for (let i = 0; i < 200; i++) { e.set({ ...werte, ping_pong: i % 2 === 0 }); vi.advanceTimersByTime(30); expect(eingang.ziele.size).toBeLessThanOrEqual(14) }
    vi.runAllTimers(); expect(eingang.ziele.size).toBe(1); e.dispose(); expect([eingang.ziele.size, vi.getTimerCount()]).toEqual([0, 0])
  })
  it("entstehen erst, wenn jemand sie benutzt; Panik setzt sie neu, ihre Eingänge bleiben", () => {
    const r = new Returns(ctx, ziel, undefined); r.tempo(0.4); r.hush(); expect(gebaut).toEqual([])
    const hall = r.input("reverb"); expect(gebaut).toContain("ConvolverNode"); expect(gebaut).not.toContain("DelayNode,DelayNode")
    r.hush(); expect(r.input("reverb")).toBe(hall); expect(gebaut.filter((x) => x === "ConvolverNode")).toHaveLength(2); r.dispose()
  })
  it("Raum: immer derselbe, jede Länge gleich laut, Dämpfung hebt nichts an, am Ende 60 dB leiser", () => {
    const wert = { length_s: 1, damping_hz: 6000 }, [l, r] = room(wert, 44100), energie = (d: Float32Array) => d.reduce((n, v) => n + v * v, 0)
    expect(room(wert, 44100)[0]).toEqual(l); expect(l).not.toEqual(r); const hell = (length_s: number) => energie(room({ length_s, damping_hz: 20000 }, 44100)[0])
    expect(hell(0.5) / hell(3)).toBeCloseTo(1, 1); expect(energie(l)).toBeLessThan(hell(1)); expect(hell(1)).toBeLessThan(1)
    const stufe = (a: number) => Math.sqrt(energie(l.slice(a * 44100, (a + 0.05) * 44100)))
    expect(20 * Math.log10(stufe(0) / stufe(0.95))).toBeCloseTo(57, -0.5)
  })
  it("Raum: bei jeder Abtastrate derselbe, tiefe und mittlere Töne kommen gleich laut heraus", () => {
    const wert = { length_s: 0.3, damping_hz: 6000 }, laut = (rate: number, hz: number) => room(wert, rate).map((d) => {
      let x = 0, y = 0; d.forEach((v, i) => { x += v * Math.cos((2 * Math.PI * hz * i) / rate); y += v * Math.sin((2 * Math.PI * hz * i) / rate) }); return 20 * Math.log10(Math.hypot(x, y))
    })
    for (const hz of [110, 205, 440, 1000, 3000, 9000]) for (const rate of [44100, 96000]) laut(rate, hz).forEach((v, i) => expect(Math.abs(v - laut(48000, hz)[i]), `${hz} Hz bei ${rate}`).toBeLessThan(0.2))
  })
  it("Raum für andere Raten ist schnell gerechnet: Am Regler darf nichts haken", () => {
    const wert = { length_s: 10, damping_hz: 6000 }, dauer = (rate: number) => { const t = performance.now(); room(wert, rate); return performance.now() - t }
    dauer(44100); expect(Math.min(...[1, 2, 3].map(() => dauer(44100)))).toBeLessThan(250)
  })
  it("Abstand im Takt, zu lange werden halbiert; Ausklang bis −60 dB", () => {
    expect([echoSeconds("1/8", 0.5), echoSeconds("1/4d", 0.5), echoSeconds("1/8t", 0.6), echoSeconds("1/1", 60 / 5)]).toEqual([0.25, 0.75, expect.closeTo(0.2), 12])
    expect([echoTail(0, 0.5), echoTail(0.5, 1)]).toEqual([0.5, expect.closeTo(10.97, 1)])
  })
  it("Tempo beim Rendern: Wechsel an ihrer Stelle, Rampen in kleinen Schritten, ein Ausschnitt zählt ab seinem Anfang", () => {
    const rufe: [number, number][] = [], spion = { tempo: (q: number, at?: number) => void rufe.push([q, at!]) }
    planTempo(spion, [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }], 1, 3); expect(rufe).toEqual([[1, 1]])
    rufe.length = 0; planTempo(spion, [{ tick: 0, bpm: 60, ramp: true }, { tick: 1920, bpm: 120 }], 0, 5)
    expect(rufe.length).toBeGreaterThan(40); expect(rufe.every(([q], i) => i === 0 || q <= rufe[i - 1][0])).toBe(true); expect(rufe.at(-1)![0]).toBe(0.5)
    expect(quarterAt([{ tick: 0, bpm: 90 }], 0)).toBeCloseTo(2 / 3)
  })
  it("Ausklang des Songs nur mit Anteilen, auch aus Gruppen", () => {
    const lied = (sends: object, gruppe?: object) => ({ tracks: [{ sends }], groups: gruppe && [{ sends: gruppe }], tempo_map: [{ tick: 0, bpm: 120 }], returns: { reverb: { length_s: 6, predelay_ms: 500, damping_hz: 6000, gain_db: 0 } } }) as unknown as Song
    expect([tailSeconds(lied({})), tailSeconds(lied({ reverb: 0.1 })), tailSeconds(lied({}, { reverb: 1 }))]).toEqual([0, 6.5, 6.5])
  })
})
