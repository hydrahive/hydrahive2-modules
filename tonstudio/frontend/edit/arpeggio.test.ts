import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { Note, Pattern } from "../types"
import { ARPEGGIO_MODES, arpeggiateNotes, type ArpeggioOptions } from "./arpeggio"
import { LIMITS } from "./limits"

const muster = (notes: Note[], length = 1920): Pattern =>
  ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] })
const griff = (tick: number, dauer: number, ...toene: number[]) => toene.map((t): Note => [tick, dauer, t, 90])
const los = (notes: Note[], o: Partial<ArpeggioOptions> = {}, length?: number, wahl = notes) =>
  arpeggiateNotes(muster(notes, length), new Set(wahl), { mode: "up", step: 120, gate: 1, octaves: 1, ...o })
const toene = (notes: Note[], o: Partial<ArpeggioOptions> = {}, length?: number) => los(notes, o, length).notes.map((n) => n[2])
const kurz = (notes: readonly Note[]) => notes.map((n) => [n[0], n[1], n[2]])

describe("Muster", () => {
  const c = griff(0, 720, 64, 60, 67)      // sechs Schritte, gezeichnet in der Folge E C G
  it("auf, ab, auf-ab ohne doppelte Wendepunkte, wie gespielt", () => {
    expect(toene(c)).toEqual([60, 64, 67, 60, 64, 67])
    expect(toene(c, { mode: "down" })).toEqual([67, 64, 60, 67, 64, 60])
    expect(toene(c, { mode: "updown" })).toEqual([60, 64, 67, 64, 60, 64])
    expect(toene(c, { mode: "played" })).toEqual([64, 60, 67, 64, 60, 67])
  })
  it("wie gespielt: Der frühere Einsatz kommt zuerst", () => {
    expect(toene([[10, 700, 60, 90], [0, 710, 67, 90], [5, 700, 64, 90]], { mode: "played", step: 240 })).toEqual([67, 64, 60])
  })
  it("zufällig: wiederholbar, nur Akkordtöne, nie derselbe zweimal nacheinander", () => {
    const lang = griff(0, 1920, 60, 64, 67)
    const eins = toene(lang, { mode: "random", step: 20, seed: 5 })
    expect(eins).toEqual(toene(lang, { mode: "random", step: 20, seed: 5 }))
    expect(eins).not.toEqual(toene(lang, { mode: "random", step: 20, seed: 6 }))
    expect([eins.length, new Set(eins), eins.some((t, i) => t === eins[i - 1])]).toEqual([96, new Set([60, 64, 67]), false])
  })
  it("zwei Töne wechseln sich ab, einer wiederholt sich, in jedem Muster", () => {
    expect(toene(griff(0, 480, 60, 64), { mode: "updown" })).toEqual([60, 64, 60, 64])
    for (const mode of ARPEGGIO_MODES) expect(toene(griff(0, 480, 60), { mode })).toEqual([60, 60, 60, 60])
  })
  it("Oktaven: nach oben, ohne doppelte Töne, höchstens 4, über 127 fällt weg", () => {
    expect(toene(c, { octaves: 2 })).toEqual([60, 64, 67, 72, 76, 79])
    expect(toene(c, { octaves: 2, mode: "down" })).toEqual([79, 76, 72, 67, 64, 60])
    expect(toene(c, { octaves: 2, mode: "played" })).toEqual([64, 60, 67, 76, 72, 79])
    expect(toene(griff(0, 480, 60, 72), { octaves: 2 })).toEqual([60, 72, 84, 60])
    expect(toene(griff(0, 720, 60), { octaves: 9 })).toEqual([60, 72, 84, 96, 60, 72])
    expect(toene(griff(0, 480, 120, 110), { octaves: 4 })).toEqual([110, 120, 122, 110])
  })
})

describe("Schritt und Länge", () => {
  it("Länge ist ein Anteil des Schritts, mindestens ein Tick, höchstens der Schritt", () => {
    const laengen = (gate: number) => los(griff(0, 480, 60, 64), { gate }).notes.map((n) => n[1])
    expect([laengen(0.5), laengen(1), laengen(3), laengen(0)]).toEqual([[60, 60, 60, 60], [120, 120, 120, 120], [120, 120, 120, 120], [1, 1, 1, 1]])
  })
  it("Triolen: Achtel alle 160 Ticks", () => {
    expect(los(griff(0, 480, 60, 64, 67), { step: 160 }).notes.map((n) => n[0])).toEqual([0, 160, 320])
  })
  it("ein angebrochener Schritt spielt erst ab der Hälfte und endet mit dem Akkord", () => {
    expect(kurz(los(griff(0, 290, 60, 64)).notes)).toEqual([[0, 120, 60], [120, 120, 64]])
    expect(kurz(los(griff(0, 310, 60, 64)).notes)).toEqual([[0, 120, 60], [120, 120, 64], [240, 70, 60]])
  })
  it("ein kurzer Akkord bekommt trotzdem einen Schritt", () => {
    expect(kurz(los(griff(0, 30, 60, 64)).notes)).toEqual([[0, 30, 60]])
  })
  it("hinter dem Pattern-Ende beginnt nichts, ausklingen darf es", () => {
    expect(kurz(los(griff(1700, 900, 60, 64)).notes)).toEqual([[1700, 120, 60], [1820, 120, 64]])
  })
})

describe("Akkorde", () => {
  it("nacheinander bleiben sie getrennt, das Muster fängt neu an", () => {
    expect(kurz(los([...griff(0, 240, 60, 64, 67), ...griff(240, 240, 65, 69)]).notes))
      .toEqual([[0, 120, 60], [120, 120, 64], [240, 120, 65], [360, 120, 69]])
  })
  it("in einer Lücke spielt nichts", () => {
    expect(los([...griff(0, 120, 60), ...griff(960, 120, 62)]).notes.map((n) => n[0])).toEqual([0, 960])
  })
  it("ungenau eingespielt ist es ein Akkord, gebunden gespielt mischen sie sich nicht", () => {
    expect(kurz(los([[8, 270, 60, 90], [0, 285, 64, 90], [240, 240, 65, 90], [246, 230, 69, 90]]).notes))
      .toEqual([[0, 120, 60], [120, 120, 64], [240, 120, 65], [360, 120, 69]])
  })
  it("ein gehaltener Bass bleibt über den Wechsel dabei und spielt am Schluss allein weiter", () => {
    expect(toene([...griff(0, 960, 36), ...griff(0, 240, 60), ...griff(240, 240, 62, 65)])).toEqual([36, 60, 36, 62, 36, 36, 36, 36])
  })
  it("derselbe Ton doppelt zählt einmal, die längere Note gilt", () => {
    const e = los([[0, 100, 60, 10], [0, 240, 60, 20], [0, 240, 64, 30]])
    expect(e.notes).toEqual([[0, 120, 60, 20], [120, 120, 64, 30]])
  })
})

describe("Form", () => {
  it("Anschlag und Zusatz kommen von der Ursprungsnote, auch in der Oktave", () => {
    const extra = { p: 0.5 }
    const e = los([[0, 480, 60, 11, extra], [0, 480, 64, 99]], { octaves: 2 })
    expect(e.notes).toEqual([[0, 120, 60, 11, extra], [120, 120, 64, 99], [240, 120, 72, 11, extra], [360, 120, 76, 99]])
    expect(e.notes[2][4]).toBe(extra)
  })
  it("nicht gewählte Noten bleiben dieselben Objekte, ausgewählt ist das Arpeggio", () => {
    const [fremd, a, b]: Note[] = [[0, 480, 40, 90], [0, 240, 60, 90], [0, 240, 64, 90]]
    const e = los([a, fremd, b], {}, 1920, [a, b, [0, 1, 1, 1]])
    expect([e.notes[0] === fremd, e.notes.length, [...e.chosen]]).toEqual([true, 3, e.notes.slice(1)])
  })
  it("nichts geändert ist dieselbe Liste", () => {
    const p = muster([...griff(0, 120, 60), ...griff(120, 120, 62), ...griff(5000, 9, 1)])
    const o: ArpeggioOptions = { mode: "up", step: 120, gate: 1, octaves: 1 }
    const e = arpeggiateNotes(p, new Set(p.notes), o)
    expect([e.notes === p.notes, e.chosen.size]).toEqual([true, 3])
    expect(arpeggiateNotes(p, new Set(), o).notes).toBe(p.notes)
    for (const falsch of [{ step: NaN }, { gate: NaN }, { octaves: Infinity }]) expect(arpeggiateNotes(p, new Set(p.notes), { ...o, ...falsch }).notes).toBe(p.notes)
  })
  it("zu viele Noten werden abgelehnt, bevor sie entstehen", () => {
    expect(() => los(griff(0, 1e9, 60), { step: 1 }, 1e9)).toThrow(LIMITS.notes.toLocaleString("de"))
  })
})

it("Zufall: alles im Pattern, nie zwei gewählte Noten zugleich, nur klingende Töne (1.500 Fälle)", () => {
  const w = seededRandom(9), bis = (n: number) => Math.floor(w() * n)
  for (let i = 0; i < 1500; i++) {
    const length = 1 + bis(1920)
    const notes = Array.from({ length: bis(16) }, (_, s): Note => [bis(length), 1 + bis(700), bis(128), 1 + bis(127), { s }])
    const p = muster(notes, length), wahl = new Set(notes.filter(() => bis(4) > 0))
    const o: ArpeggioOptions = { mode: ARPEGGIO_MODES[bis(5)], step: 1 + bis(300), gate: w() * 1.2, octaves: 1 + bis(4), seed: i }
    const e = arpeggiateNotes(p, wahl, o), am = `Fall ${i}: ${JSON.stringify({ o, notes })}`
    const arp = e.notes.filter((n) => e.chosen.has(n)).sort((a, b) => a[0] - b[0])
    expect([new Set(e.notes).size, arp.length], am).toEqual([e.notes.length, e.chosen.size])
    expect(notes.filter((n) => !wahl.has(n)).every((n) => e.notes.includes(n)), am).toBe(true)
    expect(wahl.size === 0 || arp.length > 0, am).toBe(true)
    arp.forEach((n, k) => {
      const quelle = notes[n[4]!.s!]
      const gut = n[0] >= 0 && n[0] < length && n[1] >= 1 && n[2] <= 127 && n.every((x) => typeof x === "object" || Number.isInteger(x))
        && (k === 0 || arp[k - 1][0] + arp[k - 1][1] <= n[0]) && wahl.has(quelle) && n[3] === quelle[3]
        && (n[2] - quelle[2]) % 12 === 0 && n[0] > quelle[0] - 20 && n[0] < quelle[0] + quelle[1]
      expect(gut, `${JSON.stringify(n)} ${am}`).toBe(true)
    })
    expect(arpeggiateNotes(p, wahl, o).notes, am).toEqual(e.notes)
  }
})
