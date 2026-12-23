import { describe, expect, it } from "vitest"
import { tempoClock } from "../core/time"
import { Timeline } from "./timeline"

const clock = tempoClock([{ tick: 0, bpm: 120 }]) // 960 Ticks je Sekunde
const LOOP = { from: 960, to: 2880 }

describe("Zeitachse", () => {
  it("springt am Loop-Ende lückenlos zurück", () => {
    const t = new Timeline(10, 0, clock, LOOP)
    expect([9, 10, 11, 12.5, 13, 14.5, 15, 17].map((s) => t.tickAt(s))).toEqual([0, 0, 960, 2400, 960, 2400, 960, 960])
    expect(t.spanAt(13)).toMatchObject({ at: 13, until: 15, second: 1, jump: true })
    expect(t.reaches(5)).toBe(Infinity)
  })
  it("läuft hinter dem Loop-Ende weiter und übergeht zu kurze Loops", () => {
    expect(new Timeline(0, 3, clock, LOOP).tickAt(4)).toBe(7 * 960)
    expect(new Timeline(0, 0, clock, { from: 0, to: 10 }).reaches(5)).toBe(5)
    expect(new Timeline(0, 0, clock, { from: 960, to: 0 }).reaches(5)).toBe(5)
  })
  it("behält beim Tempowechsel die Songstelle", () => {
    const t = new Timeline(0, 0, clock, null)
    t.change(2, tempoClock([{ tick: 0, bpm: 60 }]), null)
    expect([1, 2, 3].map((s) => t.tickAt(s))).toEqual([960, 1920, 2400])
  })
  it("nimmt einen Loop im Lauf an und löst ihn wieder", () => {
    const t = new Timeline(0, 0, clock, null)
    t.change(1.5, clock, LOOP)
    expect([3, 5].map((s) => t.tickAt(s))).toEqual([960, 960])
    t.change(6, clock, null)
    expect([6, 8].map((s) => t.tickAt(s))).toEqual([1920, 3840])
    expect(t.reaches(5)).toBe(9)
  })
  it("vergisst alte Abschnitte ohne den laufenden", () => {
    const t = new Timeline(0, 0, clock, LOOP)
    t.spanAt(9)
    t.prune(8)
    expect(t.tickAt(8.5)).toBe(2400)
  })
})
