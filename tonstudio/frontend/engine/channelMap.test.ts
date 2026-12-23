import { describe, expect, it } from "vitest"
import { assignChannels } from "./channelMap"

const mel = (id: string) => ({ id, drums: false })
const drum = (id: string) => ({ id, drums: true })
const slot = (s: { instance: number; channel: number }) => `${s.instance}:${s.channel}`
const many = (n: number, f = mel) => Array.from({ length: n }, (_, i) => f(`t${i}`))

describe("assignChannels", () => {
  it("Schlagzeug bekommt Kanal 9, Melodien weichen ihm aus", () => {
    const m = assignChannels([mel("a"), drum("d"), ...many(12)])
    expect(m.get("d")).toEqual({ instance: 0, channel: 9, drums: true })
    expect([...m].filter(([, s]) => s.channel === 9).map(([id]) => id)).toEqual(["d"])
  })

  it("zweite Schlagzeug-Spur liegt auf einem eigenen Kanal und bleibt Schlagzeug", () => {
    const m = assignChannels([drum("d1"), drum("d2")])
    expect(m.get("d1")).toEqual({ instance: 0, channel: 9, drums: true })
    expect(m.get("d2")?.drums).toBe(true)
    expect(m.get("d2")?.instance).toBe(0)
    expect(m.get("d2")?.channel).not.toBe(9)
  })

  it("16 Melodien passen in eine Instanz, eine davon auf Kanal 9 ohne Schlagzeug", () => {
    const m = assignChannels(many(16))
    expect(new Set([...m.values()].map((s) => s.instance))).toEqual(new Set([0]))
    expect([...m.values()].find((s) => s.channel === 9)).toEqual({ instance: 0, channel: 9, drums: false })
  })

  it("jede Spur hat ihren eigenen Platz, höchstens 4 Instanzen", () => {
    for (const n of [1, 17, 20, 33, 64]) {
      const m = assignChannels(many(n))
      expect(new Set([...m.values()].map(slot)).size).toBe(n)
      expect(Math.max(...[...m.values()].map((s) => s.instance))).toBe(Math.ceil(n / 16) - 1)
    }
  })

  it("mehr als 64 Spuren werden mit eigenem Code abgelehnt", () => {
    expect(() => assignChannels(many(65))).toThrowError(expect.objectContaining({ code: "too_many_tracks" }))
  })

  it("Löschen, Umsortieren und Hinzufügen verschiebt keine andere Spur", () => {
    const before = assignChannels([...many(20), drum("d")])
    const rest = [drum("d"), ...many(20).reverse().filter((t) => t.id !== "t3")]
    const after = assignChannels([mel("neu"), ...rest], before)
    for (const t of rest) expect(after.get(t.id)).toEqual(before.get(t.id))
    expect(slot(after.get("neu")!)).toBe(slot(before.get("t3")!))
  })

  it("Wechsel zwischen Melodie und Schlagzeug behält den Kanal", () => {
    const before = assignChannels([mel("a"), mel("b")])
    const after = assignChannels([drum("a"), mel("b")], before)
    expect(after.get("a")).toEqual({ ...before.get("a"), drums: true })
    expect(after.get("b")).toEqual(before.get("b"))
  })
})
