import { describe, expect, it } from "vitest"
import type { Note, Pattern } from "../types"
import { quantizeNotes, TRIPLET_SWING, type QuantizeOptions } from "./quantize"

const muster = (notes: Note[], length = 1920): Pattern =>
  ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] })
const n = (tick: number, duration = 100, extra?: object): Note =>
  (extra ? [tick, duration, 60, 90, extra] : [tick, duration, 60, 90]) as Note
type Extra = Partial<QuantizeOptions>
const los = (notes: Note[], o: Extra = {}, length?: number) => {
  const p = muster(notes, length)
  return quantizeNotes(p, new Set(notes), { step: 240, origin: 0, ...o })
}
const anfaenge = (ticks: number[], o: Extra = {}, length?: number) => los(ticks.map((t) => n(t)), o, length).notes.map((x) => x[0])
const stelle = (note: Note, o: Extra = {}, length?: number) => los([note], o, length).notes[0].slice(0, 2)

/** Wiederholbarer Zufall (mulberry32) */
function zufall(seed: number) {
  let a = seed
  return (bis: number) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * bis)
  }
}

describe("Raster", () => {
  it("gerade: nächster Punkt, genau in der Mitte der spätere", () => {
    expect(anfaenge([0, 11, 119, 120, 230, 250, 955])).toEqual([0, 0, 0, 240, 240, 240, 960])
  })
  it("Triolen: Achtel alle 160, Sechzehntel alle 80 Ticks", () => {
    expect(anfaenge([10, 150, 330, 470, 650], { triplet: true })).toEqual([0, 160, 320, 480, 640])
    expect(anfaenge([70, 170, 235], { step: 120, triplet: true })).toEqual([80, 160, 240])
  })
  it("punktiert: Achtel alle 360 Ticks", () => {
    expect(anfaenge([20, 350, 700, 1100, 1430], { dotted: true })).toEqual([0, 360, 720, 1080, 1440])
  })
  it("Triole und punktiert zusammen ergeben das gerade Raster", () => {
    expect(anfaenge([130, 470], { triplet: true, dotted: true })).toEqual([240, 480])
  })
  it("Swing verschiebt nur jeden zweiten Punkt", () => {
    expect(anfaenge([10, 250, 470, 730], { swing: 0.5 })).toEqual([0, 300, 480, 780])
    expect(anfaenge([10, 250, 470, 730], { swing: TRIPLET_SWING })).toEqual([0, 320, 480, 800])
    expect(anfaenge([10, 250, 470, 730], { swing: 1 })).toEqual([0, 360, 480, 840])
  })
  it("Swing lässt Triolen und punktierte Raster in Ruhe", () => {
    expect(anfaenge([150, 330], { triplet: true, swing: 1 })).toEqual([160, 320])
    expect(anfaenge([350, 700], { dotted: true, swing: 1 })).toEqual([360, 720])
  })
  it("das Raster zählt ab dem Taktstrich, nicht ab dem Pattern", () => {
    // Pattern beginnt 100 Ticks nach dem Taktstrich: Achtel liegen bei 140, 380, 620
    expect(anfaenge([130, 390, 600], { origin: 100 })).toEqual([140, 380, 620])
    // Ein Achtel nach dem Taktstrich: Der Pattern-Anfang ist selbst ein später Swing-Punkt
    expect(anfaenge([230, 500], { origin: 240, swing: 0.5 })).toEqual([240, 540])
  })
})

describe("Anfang und Ende", () => {
  it("nur Anfang: Die Länge bleibt", () => expect(stelle(n(250, 333))).toEqual([240, 333]))
  it("nur Ende: Der Anfang bleibt", () => {
    expect(stelle(n(250, 200), { starts: false, ends: true })).toEqual([250, 230])
  })
  it("beides", () => expect(stelle(n(250, 200), { ends: true })).toEqual([240, 240]))
  it("keins von beiden ändert nichts", () => {
    const p = muster([n(250)])
    expect(quantizeNotes(p, new Set(p.notes), { step: 240, origin: 0, starts: false }).notes).toBe(p.notes)
  })
  it("kurze Schläge werden einen Schritt lang statt zu verschwinden", () => {
    expect(stelle(n(235, 10), { ends: true })).toEqual([240, 240])
    expect(stelle(n(239, 10), { starts: false, ends: true })).toEqual([239, 241])
  })
  it("ein Ende auf dem Raster bleibt, auch bei kurzen Noten", () => {
    expect(stelle(n(200, 40), { starts: false, ends: true })).toEqual([200, 40])
  })
  it("ein Ende darf über das Pattern hinausklingen", () => {
    expect(stelle(n(1680, 470), { ends: true })).toEqual([1680, 480])
  })
})

describe("Stärke", () => {
  it("halbe Stärke geht den halben Weg", () => {
    expect(stelle(n(260, 200), { strength: 0.5 })).toEqual([250, 200])
    expect(stelle(n(260, 200), { strength: 0.5, ends: true })).toEqual([250, 220])
  })
  it("Stärke 0 ändert nichts, auch die Liste bleibt dieselbe", () => {
    const p = muster([n(13), n(250, 7), n(1915)])
    const e = quantizeNotes(p, new Set(p.notes), { step: 240, origin: 7, strength: 0, ends: true, swing: 1, repeats: true })
    expect(e.notes).toBe(p.notes)
    expect([...e.chosen]).toEqual(p.notes)
  })
})

describe("Pattern-Rand", () => {
  it("wiederholt sich der Block, kommt die Note an den Anfang", () => {
    expect(anfaenge([1915], { repeats: true })).toEqual([0])
    expect(stelle(n(1900, 220), { repeats: true, ends: true })).toEqual([0, 240])
  })
  it("sonst nimmt sie den letzten Rasterpunkt", () => {
    expect(anfaenge([1915])).toEqual([1680])
    expect(anfaenge([1915], { swing: 0.5 })).toEqual([1740])
  })
  it("halbe Stärke bleibt vor dem Ende, solange der Weg nicht darüber führt", () => {
    expect(anfaenge([1900], { repeats: true, strength: 0.5 })).toEqual([1910])
    expect(anfaenge([1919], { repeats: true, strength: 0.5 })).toEqual([0])
  })
  it("Raster geht nicht in der Länge auf: letzter Punkt, auch mit Wiederholung", () => {
    expect(anfaenge([1090], { repeats: true }, 1100)).toEqual([960])
    // Drei Achtel mit Swing: In der nächsten Runde wären die Paare vertauscht
    expect(anfaenge([715], { repeats: true, swing: 1 }, 720)).toEqual([480])
  })
  it("vor dem Anfang: mit Wiederholung ans Ende, sonst erster Punkt im Pattern", () => {
    expect(anfaenge([10], { origin: 20, repeats: true })).toEqual([1900])
    expect(anfaenge([10], { origin: 20 })).toEqual([220])
  })
  it("ohne Rasterpunkt im Pattern bleibt die Note", () => {
    expect(anfaenge([50], { step: 1920, origin: 100 }, 480)).toEqual([50])
  })
  it("Noten hinter dem Pattern-Ende bleiben unhörbar, wo sie sind", () => expect(anfaenge([2000])).toEqual([2000]))
})

it("nur gewählte Noten ändern sich, Zusatz und Reihenfolge bleiben, die Auswahl zieht mit", () => {
  const extra = { p: 0.5, s: 3 }
  const [a, b, c] = [n(250), n(490, 100, extra), n(480)]
  const p = muster([a, b, c])
  const e = quantizeNotes(p, new Set([b, c, n(1)]), { step: 240, origin: 0 })
  expect(e.notes).toEqual([a, [480, 100, 60, 90, extra], c])
  expect([e.notes[0] === a, e.notes[2] === c, e.notes[1][4] === extra, b[0]]).toEqual([true, true, true, 490])
  expect([e.chosen.size, e.chosen.has(e.notes[1]), e.chosen.has(c)]).toEqual([2, true, true])
})

it("volle Stärke: zweimal ist wie einmal, alles bleibt im Pattern (2.000 Zufallsfälle)", () => {
  const w = zufall(7)
  for (let i = 0; i < 2000; i++) {
    const length = [1920, 1440, 1100, 720, 333, 50][w(6)]
    const o: QuantizeOptions = {
      step: [30, 60, 120, 240, 480, 1920, 7][w(7)], triplet: w(3) === 0, dotted: w(3) === 0, swing: w(5) / 4,
      starts: w(4) > 0, ends: w(2) === 0, origin: w(3) * w(2000), repeats: w(2) === 0,
    }
    const p = muster(Array.from({ length: 12 }, () => n(w(length), 1 + w(500))), length)
    const eins = quantizeNotes(p, new Set(p.notes), o)
    const zwei = quantizeNotes({ ...p, notes: [...eins.notes] }, eins.chosen, o)
    expect(zwei.notes, JSON.stringify({ o, length })).toEqual(eins.notes)
    for (const [t, d] of eins.notes) expect(t >= 0 && t < length && d >= 1 && Number.isInteger(t) && Number.isInteger(d)).toBe(true)
  }
})
