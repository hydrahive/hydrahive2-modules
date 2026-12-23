import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { GM_NAMES } from "../midi/gm"
import type { SoundPreset } from "../types"
import { builtinLabel, familyName, findSound, gmLabel, soundGroups } from "./soundNames"

/** Die Klänge der echten mitgelieferten Klangbank */
function mitgeliefert(): SoundPreset[] {
  const data = readFileSync(join(__dirname, "../../backend/assets/FluidR3Mono_GM.sf3"))
  const at = data.lastIndexOf("phdr")
  const out: SoundPreset[] = []
  for (let p = at + 8; p < at + 8 + data.readUInt32LE(at + 4) - 38; p += 38) {
    const bank = data.readUInt16LE(p + 22)
    out.push({ name: data.toString("latin1", p, p + 20).split("\0")[0], program: data.readUInt16LE(p + 20), bank: bank & 127, drums: bank > 127 })
  }
  return out
}
const alle = mitgeliefert()

describe("Namen der mitgelieferten Klangbank", () => {
  it("128 Grundklänge und 16 Familien in beiden Sprachen, keiner doppelt", () => {
    for (const l of ["de", "en-US"]) {
      expect(new Set(Array.from({ length: 128 }, (_, i) => gmLabel(i, l)).filter(Boolean)).size).toBe(128)
      expect(new Set(Array.from({ length: 16 }, (_, i) => familyName(i, l))).size).toBe(16)
    }
    expect([0, 73, 127].map((i) => gmLabel(i, "de"))).toEqual(["Konzertflügel", "Querflöte", "Schuss"])
    expect(gmLabel(73, "en")).toBe(GM_NAMES[73])
  })
  it("jede Variante und jedes Kit hat einen Namen, innerhalb einer Gruppe keiner doppelt", () => {
    expect(alle.filter((p) => p.drums)).toHaveLength(37)
    const deutschGleich = ["Ukulele", "Standard", "Power", "TR-808", "Jazz"]
    const ohne = alle.filter((p) => (p.drums || p.bank) && builtinLabel(p, "de") === p.name)
    expect(ohne.filter((p) => !deutschGleich.includes(p.name.replace(/ \d+$/, "")))).toEqual([])
    for (const l of ["de", "en"]) for (const g of soundGroups(alle, true, "", l)) {
      expect(new Set(g.sounds.map((s) => s.label)).size, `${l} ${g.id}`).toBe(g.sounds.length)
    }
    const kit = (program: number) => builtinLabel(alle.find((p) => p.drums && p.program === program)!, "de")
    expect([8, 9, 40, 48].map(kit)).toEqual(["Raum", "Raum 1", "Besen", "Orchester"])
  })
})

describe("Suchen und finden", () => {
  const namen = (suche: string, l = "de") => soundGroups(alle, true, suche, l).flatMap((g) => g.sounds.map((s) => s.label))
  it("gruppiert nach Familien, Schlagzeug zuletzt", () => {
    const groups = soundGroups(alle, true, "", "de")
    expect(groups.map((g) => g.id)).toEqual([...Array.from({ length: 16 }, (_, i) => i), "kits"])
    expect(groups.reduce((n, g) => n + g.sounds.length, 0)).toBe(alle.length)
  })
  it("sucht in beiden Sprachen, ohne Umlaute und mit mehreren Wörtern", () => {
    expect(namen("querflote")).toEqual(["Querflöte"])
    expect(namen("flute")).toContain("Querflöte")
    expect(namen("schlagzeug besen")).toEqual(["Besen", "Besen 1", "Besen 2"])
    expect(namen("gibtesnicht")).toEqual([])
  })
  it("eigene Klangbank: Namen unverändert, Klänge und Kits getrennt", () => {
    const eigen = [{ name: "Standard", bank: 0, program: 0, drums: true }, { name: "<b>Flügel</b>", bank: 3, program: 1, drums: false }, { name: "", bank: 0, program: 4, drums: false }]
    expect(soundGroups(eigen, false, "", "de").map((g) => [g.id, g.sounds.map((s) => s.label)])).toEqual([["sounds", ["<b>Flügel</b>", "5"]], ["kits", ["Standard"]]])
  })
  it("Schlagzeug passt notfalls nach dem Programm, Klänge nur mit Bank", () => {
    expect(findSound(alle, { bank: 5, program: 40, drums: true })?.name).toBe("Brush")
    expect(findSound(alle, { bank: 5, program: 40, drums: false })).toBeUndefined()
    expect(findSound(undefined, { bank: 0, program: 0, drums: false })).toBeUndefined()
  })
})
