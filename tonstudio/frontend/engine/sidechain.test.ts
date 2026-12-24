// Seitenketten im Lauf ohne Browser: Was steht am Regler, wenn sich mitten in einem langen Ton etwas ändert? Den Klang misst
// tests/test_dynamics_browser.py.
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FlatEvent } from "../core/flatten"
import { tempoClock } from "../core/time"
import type { Song } from "../types"
import { Sidechains } from "./sidechain"
import type { SongEvents } from "./songEvents"
import { Timeline } from "./timeline"

vi.mock("./follower", () => ({ Follower: class {} }))
const ctx = { currentTime: 0 } as { currentTime: number } & BaseAudioContext
/** Regler, der seine geplanten Werte kennt */
class Param {
  plan: { at: number; v: number; ramp: boolean }[] = []
  get value() { return this.bei(ctx.currentTime) }
  setValueAtTime(v: number, at: number) { this.plan.push({ at, v, ramp: false }) }
  linearRampToValueAtTime(v: number, at: number) { this.plan.push({ at, v, ramp: true }) }
  exponentialRampToValueAtTime(v: number, at: number) { this.plan.push({ at, v, ramp: true }) }
  cancelScheduledValues(at: number) { this.plan = this.plan.filter((p) => p.at < at) }
  bei(t: number): number {
    let vor = { at: 0, v: 1 }
    for (const p of this.plan) { if (p.at > t) return p.ramp ? vor.v + ((p.v - vor.v) * (t - vor.at)) / (p.at - vor.at) : vor.v; vor = p }
    return vor.v
  }
  db(t: number) { return Math.round(20 * Math.log10(this.bei(t))) }
}
const clock = tempoClock([{ tick: 0, bpm: 120 }])
const ton = (von: number, bis: number): FlatEvent[] => [{ type: "on", time: von, pitch: 60, velocity: 100 }, { type: "off", time: bis, pitch: 60 }] as unknown as FlatEvent[]
const kette = { on: true, source: "k", pitch: null, amount_db: 12, attack_ms: 10, release_ms: 100 }
const lied = (source = "k") => ({ tracks: [{ id: "a", kind: "midi", sidechain: { ...kette, source } }, ...["k", "l"].map((id) => ({ id, kind: "midi", transpose: 0, instrument: { drums: false } }))] }) as unknown as Song
const noten = (k: FlatEvent[], l: FlatEvent[] = []) => ({ clock, endTick: 0, tracks: [{ trackId: "a", events: [] }, { trackId: "k", events: k }, { trackId: "l", events: l }] }) as unknown as SongEvents
let param: Param, ziel: Param | null, s: Sidechains, line: Timeline
const bis = (t: number) => { for (; ctx.currentTime < t; ctx.currentTime += 0.025) s.plan(line, ctx.currentTime + 0.15) }
const setze = (song: Song, e: SongEvents) => { s.set(song, e, line, ctx.currentTime + 0.125); s.plan(line, ctx.currentTime + 0.15) }
beforeEach(() => {
  ctx.currentTime = 0; ziel = param = new Param(); line = new Timeline(0, 0, clock, null)
  s = new Sidechains(ctx, { duck: () => ziel as unknown as AudioParam | null, tap: () => null })
})

describe("mitten in einem langen Ton", () => {
  it("Note gelöscht oder gekürzt: Die Spur kommt gleich zurück", () => {
    s.set(lied(), noten(ton(0.5, 120)), null, 0); s.begin(line); bis(1); expect(param.db(1)).toBe(-12)
    setze(lied(), noten([])); bis(1.6); expect(param.db(1.5)).toBe(0)
  })
  it("anderer Auslöser: Es gilt, was der neue gerade spielt", () => {
    s.set(lied(), noten(ton(0.5, 120), ton(0.7, 2)), null, 0); s.begin(line); bis(1)
    setze(lied("l"), noten(ton(0.5, 120), ton(0.7, 2))); bis(3); expect([param.db(1.9), param.db(2.5)]).toEqual([-12, 0])
  })
  it("Seitenkette erst jetzt eingeschaltet: Sie senkt sofort ab und lässt am Ende los", () => {
    line = new Timeline(0, 0, clock, null); bis(1); setze(lied(), noten(ton(0.5, 2))); bis(3); expect([param.db(0.9), param.db(1.5), param.db(2.5)]).toEqual([0, -12, 0])
  })
  it("Kanalzug entsteht erst später: Er kommt weich herunter, ohne Ruck am Notenende", () => {
    ziel = null; s.set(lied(), noten(ton(0.5, 2)), null, 0); s.begin(line); bis(1)
    ziel = param; setze(lied(), noten(ton(0.5, 2))); bis(3); expect([param.db(1.5), param.db(1.99), param.db(2.5)]).toEqual([-12, -12, 0])
    let ruck = 0; for (let t = 1; t < 2.5; t += 0.001) ruck = Math.max(ruck, Math.abs(param.bei(t + 0.001) - param.bei(t))); expect(ruck).toBeLessThan(0.12)
  })
  it("nach einem Loop-Sprung hinter den Anfang des Tons zählt er nicht mehr, auch wenn sich Noten ändern", () => {
    line = new Timeline(0, 0, clock, { from: 960, to: 1920 }); const lang = ton(0.5, 120)
    s.set(lied(), noten(lang), null, 0); s.begin(line); bis(2.5); expect([param.db(1.9), param.db(2.4)]).toEqual([-12, 0])
    setze(lied(), noten([...lang])); bis(2.9); expect(param.db(2.8)).toBe(0)
  })
})
