import { describe, expect, it } from "vitest"
import { blockEnd, GAP, paginate, PAPERS, roomOf, tighten } from "./printPages"

describe("Aufteilung in Seiten", () => {
  it("füllt Seite für Seite, die erste hat weniger Platz, keine Zeile fehlt", () => {
    expect(paginate([100, 100, 100, 100, 100], 200 + GAP, 300 + 2 * GAP)).toEqual([[0, 1], [2, 3, 4]]); expect(paginate([100, 101], 200 + GAP, 300)).toEqual([[0], [1]])
    const heights = Array.from({ length: 200 }, (_, i) => 60 + ((i * 37) % 90)), pages = paginate(heights, 500, 700)
    expect(pages.flat()).toEqual(heights.map((_, i) => i)); pages.forEach((page, n) => expect(page.reduce((sum, i) => sum + heights[i], GAP * (page.length - 1))).toBeLessThanOrEqual(n === 0 ? 500 : 700))
  })
  it("eine zu hohe Zeile steht allein, ohne leere Seite davor", () => { expect(paginate([900, 100, 900], 500, 700)).toEqual([[0], [1], [2]]); expect(paginate([], 1, 1)).toEqual([[]]) })
  it("verkleinert nur, wenn zwei Zeilen dann wirklich passen", () => {
    expect([tighten(300, 1000), tighten(900, 1000)]).toEqual([1, 1]); const f = tighten(520, 1000); expect(f).toBeLessThan(1); expect(2 * 520 * f + GAP).toBeLessThan(1000)
  })
  it("Platz auf dem Papier", () => { expect(roomOf(PAPERS.a4)).toEqual({ width: 695, first: 921, rest: 997 }); expect(roomOf(PAPERS.a4_wide).width).toBeGreaterThan(1000); expect(roomOf(PAPERS.letter).rest).toBeLessThan(997) })
  it("Blöcke: immer mindestens zwei Takte, höchstens so viele Noten, wie schnell gehen, am Ende der Rest", () => {
    expect([blockEnd(Array(100).fill(10), 0), blockEnd(Array(100).fill(100), 10), blockEnd(Array(100).fill(999), 98), blockEnd(Array(100).fill(999), 0), blockEnd(Array(100).fill(100), 0, 2), blockEnd([5], 0)]).toEqual([32, 14, 100, 2, 8, 1])
  })
})
