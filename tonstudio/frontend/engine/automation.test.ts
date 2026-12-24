// Automation ohne Browser: Was steht am Regler am Songende, nach einem Aussetzer und bei vielen Punkten? Den Klang misst
// tests/test_automation_browser.py.
import { beforeEach, expect, it } from "vitest"
import { tempoClock } from "../core/time"
import type { AutomationPoint } from "../edit/automationModel"
import type { Song } from "../types"
import { Automation } from "./automation"
import type { Control } from "./controls"
import { dbToGain, Dial } from "./gain"
import type { Strip } from "./strip"
import { Timeline } from "./timeline"

const ctx = { currentTime: 0 } as { currentTime: number } & BaseAudioContext
class Param {
  plan: { at: number; v: number; ramp: boolean }[] = []
  eintraege = 0
  get value() { return this.bei(ctx.currentTime) }
  setValueAtTime(v: number, at: number) { this.eintraege++; this.plan.push({ at, v, ramp: false }) }
  linearRampToValueAtTime(v: number, at: number) { this.eintraege++; this.plan.push({ at, v, ramp: true }) }
  cancelScheduledValues(at: number) { this.plan = this.plan.filter((p) => p.at < at) }
  bei(t: number): number {
    let vor = { at: 0, v: 1 }
    for (const p of this.plan) { if (p.at > t) return p.ramp ? vor.v + ((p.v - vor.v) * (t - vor.at)) / (p.at - vor.at) : vor.v; vor = p }
    return vor.v
  }
  db(t: number) { return Math.round(200 * Math.log10(this.bei(t))) / 10 }
}
const lied = (points: AutomationPoint[]) => ({ tracks: [{ id: "a", sends: {}, automation: [{ param: "gain_db", on: true, points }] }], master: {}, tempo_map: [{ tick: 0, bpm: 120 }] }) as unknown as Song
const AUSBLENDEN = [{ tick: 0, value: 0 }, { tick: 1920, value: -40 }]
let param: Param, dial: Dial, auto: Automation, line: Timeline
const bis = (t: number) => { for (; ctx.currentTime < t; ctx.currentTime += 0.025) auto.plan(line, ctx.currentTime + 0.15) }
beforeEach(() => {
  ctx.currentTime = 0; param = new Param(); dial = new Dial(ctx, param as unknown as AudioParam, 1); line = new Timeline(0.1, 0, tempoClock([{ tick: 0, bpm: 120 }]), null)
  const control: Control = { dial, keys: ["gain_db"], value: (read) => dbToGain(read("gain_db")) }
  auto = new Automation(ctx, (owner) => (owner.kind === "track" ? { controls: () => [control], knob: () => 0 } as unknown as Strip : null))
})

it("Songende nach einem Ausblenden: Der Ausklang bleibt leise, erst danach geht der Regler zurück", () => {
  auto.set(lied(AUSBLENDEN), null); auto.begin(line); bis(2.2); auto.ended()
  expect([param.db(1.1), param.db(2.5), param.db(5), param.db(6)]).toEqual([-20, -40, -40, 0])
  ctx.currentTime = 2.6; dial.to(0.5); expect(param.db(2.7)).toBe(-6)          // ein Handgriff gilt sofort
})
it("Regler drehen während der Kurve gilt erst nach dem Stopp", () => {
  auto.set(lied(AUSBLENDEN), null); auto.begin(line); bis(1); dial.to(0.5); bis(1.2); expect(param.db(1.1)).toBe(-20)
  auto.stop(); expect(param.db(1.3)).toBe(-6)
})
it("stand die Seite still, geht es an der richtigen Stelle weiter", () => {
  auto.set(lied(AUSBLENDEN), null); auto.begin(line); bis(0.5); ctx.currentTime = 1.5; bis(1.7); expect(param.db(1.6)).toBe(-30)
})
it("10.000 Punkte: Geplant wird nur das nahe Fenster", () => {
  auto.set(lied(Array.from({ length: 10_000 }, (_, i) => ({ tick: i * 5, value: -(i % 20) }))), null); auto.begin(line); auto.plan(line, 0.15)
  expect(param.eintraege).toBeLessThan(60)
})
it("Regler einer abgebauten Kette bleiben stehen, ein eben erst eingebauter springt gleich auf den Kurvenwert", () => {
  auto.set(lied(AUSBLENDEN), null); auto.begin(line); bis(1); dial.retire(); const vorher = param.db(1.05)
  auto.set({ tracks: [], master: {}, tempo_map: [] } as unknown as Song, line); expect(param.db(1.05)).toBe(vorher)
  expect([dial.fresh, new Dial(ctx, param as unknown as AudioParam, 1).fresh]).toEqual([false, true])
})
