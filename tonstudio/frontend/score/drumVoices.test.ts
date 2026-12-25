import { describe, expect, it } from "vitest"
import { scoreBars } from "./bars"
import { writeDrums } from "./drumVoices"
import type { Entry } from "./voices"

const { bars } = scoreBars([{ tick: 0, num: 4, den: 4 }], 1920)
const hits = (pitch: number, ...at: number[]) => at.map((start) => ({ start, end: start + 60, pitch }))
const write = (...lists: { start: number; end: number; pitch: number }[][]) => writeDrums(lists.flat().sort((a, b) => a.start - b.start), bars, [[]])[0]
const text = (voice: Entry[]) => voice.map((e) => `${e.at}+${e.length}${e.heads.length > 0 ? `:${e.heads.map((h) => h.pitch).join("/")}` : e.hidden ? " weg" : " Pause"}`)
const full = (voices: Entry[][]) => voices.map((v) => v.reduce((sum, e) => { expect(e.at).toBe(sum); return sum + e.length }, 0))

describe("Schlagzeug in zwei Stimmen", () => {
  it("Hi-Hat oben, Bassdrum und Snare unten, beide Stimmen füllen den Takt", () => {
    const voices = write(hits(42, 0, 240, 480, 720, 960, 1200, 1440, 1680), hits(36, 0, 960), hits(38, 480, 1440))
    expect(voices.map((v) => [...new Set(v.map((e) => e.stem))])).toEqual([["up"], ["down"]])
    expect(text(voices[0])).toEqual([0, 240, 480, 720, 960, 1200, 1440, 1680].map((t) => `${t}+240:42`))
    expect(text(voices[1])).toEqual(["0+480:36", "480+480:38", "960+480:36", "1440+480:38"]); expect(full(voices)).toEqual([1920, 1920])
  })
  it("Pausen neben Schlägen der anderen Stimme sind weg, wo beide schweigen, steht genau eine", () => {
    const voices = write(hits(49, 0), hits(36, 0, 480))
    expect(full(voices)).toEqual([1920, 1920])
    const seen = voices.flat().filter((e) => !e.hidden && e.heads.length === 0), hidden = voices.flat().filter((e) => e.hidden)
    expect(seen.length).toBeGreaterThan(0); expect(hidden.length).toBeGreaterThan(0)
    for (const a of seen) for (const b of voices.flat()) if (a !== b && !b.hidden) expect(a.at >= b.at + b.length || b.at >= a.at + a.length).toBe(true)
  })
  it("Nur eine Art: eine Stimme mit ihrer Halsrichtung und sichtbaren Pausen", () => {
    const [only, ...none] = write(hits(36, 0, 960)); expect(none).toEqual([]); expect(only.every((e) => e.stem === "down" && !e.hidden)).toBe(true)
    expect(write(hits(51, 0))[0][0].stem).toBe("up"); expect(write()[0]).toHaveLength(1)
  })
  it("Rand der Snare und getretene Hi-Hat gehören nach unten, Tom ebenso", () => {
    for (const pitch of [37, 44, 41, 50]) expect(write(hits(pitch, 0))[0][0].stem).toBe("down")
    for (const pitch of [42, 46, 49, 53, 60]) expect(write(hits(pitch, 0))[0][0].stem).toBe("up")
  })
})
