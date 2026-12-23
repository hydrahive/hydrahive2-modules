import { expect, it } from "vitest"
import { fitLower, LOWER_DEFAULT, LOWER_MIN, parseLower } from "./lowerHeight"

it("bleibt zwischen Mindesthöhe und 60 % des Fensters, auch in winzigen Fenstern", () => {
  expect([50, 300.4, 5000].map((h) => fitLower(h, 1000))).toEqual([LOWER_MIN, 300, 600])
  expect(fitLower(300, 100)).toBe(LOWER_MIN)
})
it("unbrauchbar Gemerktes wird zur Standardhöhe", () => {
  expect(["", "NaN", "-5", "1e9", "320"].map(parseLower)).toEqual([LOWER_DEFAULT, LOWER_DEFAULT, LOWER_DEFAULT, LOWER_DEFAULT, 320])
})
