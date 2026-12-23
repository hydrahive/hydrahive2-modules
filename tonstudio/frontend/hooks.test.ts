// Ein Hook hinter `&&`, `||` oder `?` läuft nicht bei jedem Zeichnen. React bricht dann ab und die Seite bleibt weiß.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

const CONDITIONAL = /(?:&&|\|\||\?\??)\s*use[A-Z]\w*\(/

it("erkennt einen Hook hinter einer Bedingung", () => {
  expect(CONDITIONAL.test("const a = end === 0 && useRecorder((s) => s.state)")).toBe(true)
  expect(CONDITIONAL.test("const a = b ?? useThing()")).toBe(true)
  expect(CONDITIONAL.test("const a = useRecorder((s) => s.state === \"off\") && b")).toBe(false)
})

it("kein Hook steht hinter einer Bedingung", () => {
  const files = readdirSync(__dirname, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !/(^|\/)(vendor|node_modules)\//.test(f))
  expect(files.length).toBeGreaterThan(100)
  const found = files.flatMap((f) => readFileSync(join(__dirname, f), "utf8").split("\n")
    .flatMap((line, i) => (CONDITIONAL.test(line) ? [`${f}:${i + 1}`] : [])))
  expect(found).toEqual([])
})
