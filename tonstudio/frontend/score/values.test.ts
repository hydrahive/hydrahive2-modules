import { expect, it } from "vitest"
import type { ScoreBar } from "./bars"
import { plainValues, tripletValues, writeSpan, type Value } from "./values"

const takt = (num = 4, den = 4): ScoreBar => ({ number: 1, start: 0, end: 0, at: 0, length: (num * 1920) / den, num, den, short: false })
const kurz = { whole: "1", half: "2", quarter: "4", eighth: "8", "16th": "16", "32nd": "32" }
const text = (values: Value[]) => values.map((v) => `${kurz[v.name]}${v.dot ? "." : ""}${v.triplet ? "t" : ""}`).join(" ")
const note = (from: number, to: number, bar = takt()) => text(plainValues(bar, from, to, false)), pause = (from: number, to: number, bar = takt()) => text(plainValues(bar, from, to, true))

it("Noten auf dem Schlag, punktiert, zusammengesetzt", () => {
  expect([[0, 1920], [0, 1440], [480, 1440], [0, 720], [0, 360], [0, 180], [0, 60], [0, 600], [0, 840], [960, 1920]].map(([a, b]) => note(a, b))).toEqual(["1", "2.", "2", "4.", "8.", "16.", "32", "4 16", "4 8.", "2"])
})
it("Noten neben dem Schlag: Die Schläge bleiben erkennbar, die übliche Synkope bleibt eine Note", () => {
  expect([[240, 720], [1200, 1680], [720, 1200], [120, 480], [240, 960], [420, 540], [180, 300], [60, 480]].map(([a, b]) => note(a, b))).toEqual(["4", "4", "8 8", "8.", "8 4", "32 32", "32 32", "32 8."])
})
it("Pausen liegen immer auf ihrem Raster und sind nicht punktiert", () => {
  expect([[480, 1920], [0, 1440], [240, 720], [120, 480], [0, 720]].map(([a, b]) => pause(a, b))).toEqual(["4 2", "2 4", "8 8", "16 8", "4 8"])
})
it("6/8 und 9/8 zählen in punktierten Vierteln, 7/8 ab dem Taktstrich", () => {
  expect([note(0, 1440, takt(6, 8)), note(0, 720, takt(6, 8)), note(0, 2160, takt(9, 8)), note(480, 960, takt(6, 8)), note(240, 720, takt(6, 8)), pause(0, 720, takt(6, 8)), note(0, 1680, takt(7, 8)), note(0, 2880, takt(12, 8)), note(0, 720, takt(12, 16))])
    .toEqual(["2.", "4.", "2. 4.", "8 8", "4", "4.", "2 4.", "1.", "4."])
})
it("Triolen", () => {
  expect([[0, 80], [0, 160], [0, 240], [0, 320], [80, 480]].map(([a, b]) => text(tripletValues(a, b)))).toEqual(["16t", "8t", "8.t", "4t", "4t 16t"])
  const range = [{ from: 480, to: 960 }]
  expect([[0, 640], [640, 1440], [480, 960], [0, 1920]].map(([a, b]) => text(writeSpan(takt(), range, a, b, false)))).toEqual(["4 8t", "4t 4", "4", "1"])
})
it("jede Lage in jedem Takt: lückenlos und genau so lang", () => {
  for (const [num, den] of [[4, 4], [3, 4], [6, 8], [7, 8], [5, 4], [2, 2], [12, 8], [3, 8], [9, 16], [6, 32], [1, 32], [99, 4]]) {
    const bar = takt(num, den), last = Math.min(bar.length, 3840)
    for (let a = 0; a < last; a += 60) for (let b = a + 60; b <= last; b += 60) for (const rest of [false, true]) {
      let at = a
      for (const v of plainValues(bar, a, b, rest)) { if (v.at !== at || v.length < 60) throw new Error(`${num}/${den} ${a}–${b}`); at += v.length }
      if (at !== b) throw new Error(`${num}/${den} ${a}–${b} endet bei ${at}`)
    }
  }
})
