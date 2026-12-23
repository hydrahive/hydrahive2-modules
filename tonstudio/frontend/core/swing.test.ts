import { expect, it } from "vitest"
import type { Pattern } from "../types"
import { swung, unswung } from "./place"

it("`unswung` ist die Umkehrung von `swung`, auch bei Triolen, ungerader Schrittzahl und eigenem Swing der Zeile", () => {
  for (const [length, steps] of [[1920, 16], [1920, 12], [1680, 7], [1000, 64]]) for (const swing of [0, 0.3, 2 / 3, 1]) {
    const p: Pattern = { name: "", kind: "drums", length, grid: { steps, swing, rows: { 42: { swing: 0.5 } } }, notes: [], events: [] }
    for (const pitch of [36, 42]) for (let tick = 0; tick < length; tick += 7) {
      expect(Math.abs(swung(p, unswung(p, tick, pitch), pitch) - tick)).toBeLessThanOrEqual(1)
    }
  }
})
