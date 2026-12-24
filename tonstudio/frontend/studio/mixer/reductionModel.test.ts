import { expect, it } from "vitest"
import { easeReduction, reductionText } from "./reductionModel"

it("Absenkung: springt sofort hinunter, kommt langsam zurück und nie über 0", () => {
  expect(easeReduction(0, -6, 0.02)).toBe(-6)
  expect(easeReduction(-6, -1, 0.1)).toBeCloseTo(-4, 9)
  expect(easeReduction(-6, -5.5, 0.1)).toBe(-5.5)
  expect(easeReduction(-1, 0, 1)).toBeCloseTo(0, 9)
  expect([reductionText(-3.24, "de"), reductionText(-0.04, "de"), reductionText(-12, "en")]).toEqual(["-3,2", "0", "-12.0"])
})
