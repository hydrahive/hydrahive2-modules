// Weg Spur → Gruppe → Summe ohne Browser: Wohin hängt was, und verschwindet beim Umhängen alles Alte?
import { beforeEach, describe, expect, it, vi } from "vitest"
import { Buses, mixOf } from "./buses"
import { dbToGain, Strip } from "./strip"

class Param { value: number; constructor(v = 0) { this.value = v } cancelScheduledValues() {} setValueAtTime(v: number) { this.value = v } linearRampToValueAtTime(v: number) { this.value = v } }
class Node {
  gain: Param; pan: Param; ziele = new Set<Node>()
  constructor(_ctx?: unknown, o: { gain?: number; pan?: number } = {}) { this.gain = new Param(o.gain ?? 1); this.pan = new Param(o.pan) }
  connect(z: Node) { this.ziele.add(z); return z }
  disconnect(z?: Node) { if (z) this.ziele.delete(z); else this.ziele.clear() }
}
/** Gesamte Verstärkung aller Wege von einem Knoten zum Ausgang */
const weg = (von: Node, zu: Node): number => (von === zu ? 1 : [...von.ziele].reduce((n, z) => n + von.gain.value * weg(z, zu), 0))
const ctx = { currentTime: 0 } as BaseAudioContext
const an = { gainDb: 0, pan: 0, audible: true }
let aus: Node
beforeEach(() => {
  vi.useFakeTimers(); aus = new Node()
  for (const name of ["GainNode", "StereoPannerNode", "ChannelSplitterNode", "AnalyserNode"]) vi.stubGlobal(name, Node)
})
const pegel = (s: Strip) => weg(s.input as unknown as Node, aus)
const bau = (gruppen: [string, number][], masterDb = 0) => ({ groups: gruppen.map(([id, gainDb]) => ({ id, gainDb, pan: 0 })), masterDb })

describe("Gruppen und Summe", () => {
  it("jede wirkt genau einmal, ohne oder mit unbekannter Gruppe geht es direkt in die Summe", () => {
    const b = new Buses(ctx, aus as unknown as AudioNode, bau([["g", -12]], -6))
    const [frei, drin, fremd] = [undefined, "g", "weg"].map((g) => new Strip(ctx, b.input(g), an))
    expect([frei, drin, fremd].map(pegel)).toEqual([dbToGain(-6), dbToGain(-12) * dbToGain(-6), dbToGain(-6)].map((x) => expect.closeTo(x, 9)))
    b.set(bau([["g", 0]], -60)); expect([frei, drin].map(pegel)).toEqual([0, 0])
  })
  it("Gruppe wechseln und auflösen: Danach gibt es nur den neuen Weg, die alte Gruppe hängt nirgends mehr", () => {
    const b = new Buses(ctx, aus as unknown as AudioNode, bau([["g", -12], ["h", -6]]))
    const s = new Strip(ctx, b.input("g"), an), alt = b.input("g") as unknown as Node
    s.route(b.input("h")); expect(pegel(s)).toBeCloseTo(dbToGain(-6)); vi.runAllTimers(); expect(pegel(s)).toBeCloseTo(dbToGain(-6))
    b.set(bau([["g", -12]])); s.route(b.input("h")); vi.runAllTimers(); expect(pegel(s)).toBe(1)
    b.set(bau([])); vi.runAllTimers(); expect(weg(alt, aus)).toBe(0); expect(vi.getTimerCount()).toBe(0)
  })
  it("hin und her in schneller Folge lässt nichts doppelt stehen, dispose räumt auch Laufendes weg", () => {
    const b = new Buses(ctx, aus as unknown as AudioNode, bau([["g", 0], ["h", 0]])), s = new Strip(ctx, b.input("g"), an)
    for (let i = 0; i < 9; i++) { s.route(b.input(i % 2 ? "g" : "h")); vi.advanceTimersByTime(10) }
    vi.runAllTimers(); expect(pegel(s)).toBe(1)
    s.route(b.input("g")); b.set(bau([])); s.dispose(); b.dispose(); expect([pegel(s), vi.getTimerCount()]).toEqual([0, 0])
  })
  it("Felder, die im Song fehlen, stehen auf 0", () => {
    const g = { id: "g", name: "", color: null, mute: false, solo: false }
    expect(mixOf({ groups: [g, { ...g, id: "h", gain_db: -3, pan: 1 }], master: { gain_db: -6, loudness_lufs: -14 } })).toEqual({ groups: [{ id: "g", gainDb: 0, pan: 0 }, { id: "h", gainDb: -3, pan: 1 }], masterDb: -6 })
    expect(mixOf({})).toEqual({ groups: [], masterDb: 0 })
  })
})

it("Anteile für Hall und Echo folgen dem Gruppen-Fader, auch wenn er von ganz unten wieder hochkommt", () => {
  const b = new Buses(ctx, aus as unknown as AudioNode, bau([["g", -60]])), hall = new Node(), s = new Strip(ctx, b.input("g"), an)
  const anteil = () => weg(s.input as unknown as Node, hall), schick = () => s.send({ reverb: 0.5 }, () => hall as unknown as AudioNode, false, b.factor("g"))
  schick(); expect(anteil()).toBe(0)
  b.set(bau([["g", -6]])); schick(); expect(anteil()).toBeCloseTo(0.5 * dbToGain(-6)); expect([b.factor(), b.factor("weg")]).toEqual([1, 1])
})
