import { describe, expect, it, vi } from "vitest"
import type { Clip } from "../types"
import { type Fade, fadeAt, fadePoints, planFade, sameFade } from "./fades"
import { clipPieces } from "./loopPieces"

const fade = (more: Partial<Fade> = {}): Fade => ({ from: 2, to: 6, fadeIn: 1, fadeOut: 2, ...more })

describe("Blenden eines Clips", () => {
  it("steigt, hält und fällt gerade, davor und danach still", () => {
    expect([1, 2, 2.5, 3, 4, 5, 6, 7].map((t) => fadeAt(fade(), t))).toEqual([0, 0, 0.5, 1, 1, 0.5, 0, 0])
    expect([2, 5, 6].map((t) => fadeAt(fade({ fadeIn: 0 }), t))).toEqual([1, 0.5, 0])
    expect([2, 3, 6].map((t) => fadeAt(fade({ fadeOut: 0 }), t))).toEqual([0, 1, 1])
  })
  it("zusammen länger als der Clip: Sie treffen sich in gleicher Steilheit", () => {
    const f = fade({ fadeIn: 6, fadeOut: 2 })
    expect(fadePoints(f)).toEqual([[2, 0], [5, 0.5], [5, 0.5], [6, 0]])
    expect(fadeAt(f, 3.5)).toBeCloseTo(0.25); expect(fadeAt(f, 5.5)).toBeCloseTo(0.25)
  })
  it("Start mitten in der Blende: mit ihrem Stand dort, nur die Punkte danach", () => {
    const param = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }
    planFade(param as unknown as AudioParam, fade(), 10, (second) => second + 7.5)          // Songstelle 2,5
    expect(param.setValueAtTime.mock.calls).toEqual([[0.5, 10]])
    expect(param.linearRampToValueAtTime.mock.calls).toEqual([[1, 10.5], [1, 11.5], [0, 13.5]])
  })
  it("derselbe Verlauf: Ohne Ausblenden darf das Ende wandern", () => {
    expect(sameFade(undefined, undefined)).toBe(true); expect(sameFade(fade(), undefined)).toBe(false); expect(sameFade(fade(), fade())).toBe(true)
    expect(sameFade(fade({ fadeOut: 0 }), fade({ fadeOut: 0, to: 9 }))).toBe(true); expect(sameFade(fade(), fade({ to: 9 }))).toBe(false)
  })
  it("clipPieces: Ohne Blenden fehlt das Feld, das Ausblenden endet mit der Datei, wenn sie kürzer ist", () => {
    const clip: Clip = { id: "c", source_rel: "x", t_start: 1, src_start: 1, src_end: 9, gain_db: 0, fade_in: 0, fade_out: 0.5 }, buffer = { duration: 4 } as AudioBuffer
    expect(clipPieces([clip], () => buffer)[0].fade).toEqual({ from: 1, to: 4, fadeIn: 0, fadeOut: 0.5 })
    expect("fade" in clipPieces([{ ...clip, fade_out: 0 }], () => buffer)[0]).toBe(false)
  })
})
