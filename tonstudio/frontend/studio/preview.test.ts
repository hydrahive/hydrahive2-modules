import { beforeEach, expect, it, vi } from "vitest"

const fake = vi.hoisted(() => ({ log: [] as string[], wait: null as Promise<void> | null, fail: false }))
vi.mock("./player", () => ({ bankLoader: () => async () => new ArrayBuffer(0) }))
vi.mock("../engine/engine", () => ({
  createEngine: async () => {
    fake.log.push("motor")
    return {
      panic: () => undefined,
      setTracks: async ([t]: { program: number }[]) => {
        if (fake.wait) await fake.wait
        if (fake.fail) throw new Error("fehlt")
        fake.log.push(`klang ${t.program}`)
      },
      noteOn: (_: string, pitch: number) => fake.log.push(`an ${pitch}`), noteOff: () => undefined,
      dispose: async () => { fake.log.push("motor weg") },
    }
  },
}))
import { closePreview, phrase, preview } from "./preview"

const klang = (program: number, drums = false) => ({ soundfont: "builtin", bank: 0, program, drums })
const ruhe = () => new Promise((r) => setTimeout(r, 0))
beforeEach(async () => {
  vi.stubGlobal("AudioContext", class { currentTime = 0; async close() { fake.log.push("kontext zu") } })
  closePreview()
  await ruhe()
  Object.assign(fake, { log: [], wait: null, fail: false })
})

it("ein Motor für alle Klänge, beim Schließen ist er weg", async () => {
  await preview("p", klang(0))
  await preview("p", klang(5))
  closePreview()
  await ruhe()
  expect(fake.log.filter((l) => !l.startsWith("an"))).toEqual(["motor", "klang 0", "klang 5", "motor weg", "kontext zu"])
  expect(fake.log.filter((l) => l.startsWith("an"))).toHaveLength(8)
})
it("spielt nur den zuletzt gewählten Klang und nichts nach dem Schließen", async () => {
  let fertig = () => {}
  fake.wait = new Promise((r) => { fertig = r })
  const erster = preview("p", klang(0)), zweiter = preview("p", klang(33))
  await ruhe()
  fertig()
  await Promise.all([erster, zweiter])
  expect(fake.log.filter((l) => l.startsWith("an"))).toEqual(["an 36", "an 40", "an 43", "an 48"])
  fake.log = []
  const dritter = preview("p", klang(0))
  closePreview()
  await dritter
  expect(fake.log.filter((l) => l.startsWith("an"))).toEqual([])
})
it("meldet einen Fehler und fängt danach neu an", async () => {
  fake.fail = true
  await expect(preview("p", klang(0))).rejects.toThrow("fehlt")
  fake.fail = false
  await preview("p", klang(0))
  expect(fake.log.filter((l) => l === "motor")).toHaveLength(2)
})
it("Schlagzeug spielt Trommeln", () => {
  expect(phrase(klang(0, true)).map((n) => n[2])).toContain(38)
})
