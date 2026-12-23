import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { Note, Pattern } from "../types"
import { applyGroove, grooveOf, humanizeNotes, quantizeNotes, TRIPLET_SWING, type GrooveOptions, type HumanizeOptions, type QuantizeOptions } from "./quantize"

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

const zufall = (seed: number) => {
  const w = seededRandom(seed)
  return (bis: number) => Math.floor(w() * bis)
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

it("ein ungültiger Rasterabstand ändert nichts", () => {
  for (const step of [NaN, Infinity, 0, -240]) {
    expect(anfaenge([13, 250], { step, ends: true })).toEqual([13, 250])
    expect(grooveOf(muster([n(13)], 50), step).step).toBe(1)
  }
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

const v = (tick: number, velocity: number, duration = 100): Note => [tick, duration, 60, velocity]

describe("Groove", () => {
  const vorlage = muster([v(10, 100), v(30, 80), v(230, 60), v(965, 127), v(1900, 90)], 1920)
  const groove = grooveOf(vorlage, 240)
  const drauf = (notes: Note[], o: Partial<GrooveOptions> = {}, length?: number, g = groove) => {
    const p = muster(notes, length)
    return applyGroove(p, new Set(notes), g, { timing: 1, velocity: 1, origin: 0, ...o })
  }
  const kurz = (notes: readonly Note[]) => notes.map((x) => [x[0], x[3]])

  it("liest Mittelwerte je Stelle, leere Stellen sind leer, kurz vor dem Ende zählt zur Eins", () => {
    expect(groove.points).toHaveLength(8)
    expect(groove.points[0]).toEqual({ shift: 20 / 3, velocity: 90 })      // 10, 30 und -20
    expect(groove.points[1]).toEqual({ shift: -10, velocity: 60 })
    expect(groove.points[4]).toEqual({ shift: 5, velocity: 127 })
    expect([2, 3, 5, 6, 7].map((i) => groove.points[i])).toEqual([null, null, null, null, null])
  })
  it("überträgt Einsatz und Anschlag, die Länge bleibt", () => {
    expect(drauf([v(245, 100, 333)]).notes).toEqual([[230, 333, 60, 60]])
    expect(kurz(drauf([v(250, 100)], { timing: 0.5, velocity: 0.5 }).notes)).toEqual([[240, 80]])
    expect(kurz(drauf([v(250, 100)], { timing: 0 }).notes)).toEqual([[250, 60]])
    expect(kurz(drauf([v(250, 100)], { velocity: 0 }).notes)).toEqual([[230, 100]])
  })
  it("leere Stellen und ein leerer Groove lassen alles stehen", () => {
    const noten = [v(490, 100), v(715, 3)], alle = [v(1, 9), v(250, 100)]
    expect(drauf(noten).notes).toEqual(noten)
    expect(drauf(noten).notes[0]).toBe(noten[0])
    const p = muster(alle)
    expect(applyGroove(p, new Set(alle), grooveOf(muster([]), 240), { timing: 1, velocity: 1, origin: 0 }).notes).toBe(p.notes)
  })
  it("Stärke 0 ändert nichts", () => {
    const p = muster([v(250, 100)])
    expect(applyGroove(p, new Set(p.notes), groove, { timing: 0, velocity: 0, origin: 0 }).notes).toBe(p.notes)
  })
  it("läuft in längeren Patterns von vorn weiter und richtet sich nach dem Taktstrich", () => {
    expect(kurz(drauf([v(2160, 100)], {}, 3840).notes)).toEqual([[2150, 60]])
    expect(kurz(drauf([v(0, 100)], { origin: 960 }).notes)).toEqual([[5, 127]])
    expect(grooveOf(muster([v(0, 70)]), 240, 960).points[4]).toEqual({ shift: 0, velocity: 70 })
  })
  it("Rand: Mit Wiederholung im Kreis, sonst hält die Note an", () => {
    const frueh = grooveOf(muster([v(1900, 90)]), 240)      // die Eins 20 Ticks zu früh
    expect(kurz(drauf([v(0, 90)], { repeats: true }, 1920, frueh).notes)).toEqual([[1900, 90]])
    expect(kurz(drauf([v(1900, 90)], { repeats: true }, 1920, frueh).notes)).toEqual([[1900, 90]])
    expect(kurz(drauf([v(4, 90)], {}, 1920, frueh).notes)).toEqual([[0, 90]])
    const spaet = grooveOf(muster([v(20, 90)]), 240)
    expect(kurz(drauf([v(1910, 90)], { repeats: true }, 1920, spaet).notes)).toEqual([[20, 90]])
    expect(kurz(drauf([v(1910, 90)], {}, 1920, spaet).notes)).toEqual([[1910, 90]])
  })
  it("zweimal ist wie einmal, Noten bleiben im Pattern, Anschlag 1–127 (1.000 Zufallsfälle)", () => {
    const w = zufall(11)
    for (let i = 0; i < 1000; i++) {
      const length = [1920, 3840, 1100, 720][w(4)], step = [60, 80, 120, 240][w(4)]
      const zufaellig = (len: number) => muster(Array.from({ length: 10 }, () => v(w(len), 1 + w(127))), len)
      const g = grooveOf(zufaellig([1920, 3840, 1000][w(3)]), step, w(2) * w(900))
      const o = { timing: 1, velocity: 1, origin: w(2) * w(2000), repeats: w(2) === 0 }
      const p = zufaellig(length)
      const eins = applyGroove(p, new Set(p.notes), g, o)
      const zwei = applyGroove({ ...p, notes: [...eins.notes] }, eins.chosen, g, o)
      expect(zwei.notes, JSON.stringify({ o, length, step })).toEqual(eins.notes)
      for (const [t, , , a] of eins.notes) expect(t >= 0 && t < length && a >= 1 && a <= 127 && Number.isInteger(t) && Number.isInteger(a)).toBe(true)
    }
  })
})

describe("Vermenschlichen", () => {
  const los = (p: Pattern, o: Partial<HumanizeOptions> = {}) =>
    humanizeNotes(p, new Set(p.notes), { ticks: 12, velocity: 10, length: 20, seed: 1, ...o })
  const viele = muster(Array.from({ length: 1000 }, (_, i) => v([0, 960, 1919][i % 3], [1, 64, 127][i % 3], [1, 10, 200][i % 3])))

  it("derselbe Startwert ergibt dasselbe, ein anderer etwas anderes", () => {
    expect(los(viele).notes).toEqual(los(viele).notes)
    expect(los(viele, { seed: 2 }).notes).not.toEqual(los(viele).notes)
  })
  it("bleibt in den Grenzen und nutzt sie aus", () => {
    const e = los(viele).notes
    const spanne = (rest: number, feld: 0 | 1 | 3) => {
      const werte = e.filter((_, i) => i % 3 === rest).map((x) => x[feld])
      return [Math.min(...werte), Math.max(...werte)]
    }
    expect([0, 1, 2].map((r) => spanne(r, 0))).toEqual([[0, 12], [948, 972], [1907, 1919]])
    expect([0, 1, 2].map((r) => spanne(r, 3))).toEqual([[1, 11], [54, 74], [117, 127]])
    expect([0, 1, 2].map((r) => spanne(r, 1))).toEqual([[1, 21], [5, 30], [180, 220]])
  })
  it("Akkordtöne bewegen sich einzeln", () => {
    const akkord = muster([60, 64, 67, 71].map((ton): Note => [480, 240, ton, 90]))
    expect(new Set(los(akkord).notes.map((x) => x[0])).size).toBeGreaterThan(1)
  })
  it("ein Regler ändert die anderen Würfe nicht, alles auf 0 ändert nichts", () => {
    const einsaetze = (o: Partial<HumanizeOptions>) => los(viele, o).notes.map((x) => x[0])
    expect(einsaetze({ velocity: 0, length: 0 })).toEqual(einsaetze({}))
    expect(los(viele, { ticks: 0, velocity: 0, length: 0 }).notes).toBe(viele.notes)
  })
  it("Zusatz bleibt, nicht gewählte Noten bleiben dieselben Objekte", () => {
    const [a, b] = [n(480), n(960, 100, { r: 3 })]
    const e = humanizeNotes(muster([a, b]), new Set([b]), { ticks: 50, velocity: 20, length: 50, seed: 3 })
    expect([e.notes[0] === a, e.notes[1][4], e.notes[1] !== b, [...e.chosen]]).toEqual([true, { r: 3 }, true, [e.notes[1]]])
  })
})

it("15.000 Noten in unter 16 ms", () => {
  const w = zufall(3), length = 1920 * 200
  const p = muster(Array.from({ length: 15_000 }, () => v(w(length), 1 + w(127), 1 + w(400))), length), alle = new Set(p.notes)
  const groove = grooveOf(p, 120)
  // Der schnellste von zehn Läufen: Gemessen wird die Rechnung, nicht was sonst auf dem Rechner läuft.
  const dauer = (lauf: () => unknown) => Math.min(...Array.from({ length: 10 }, () => {
    const von = performance.now()
    lauf()
    return performance.now() - von
  }))
  const zeiten = {
    quantize: dauer(() => quantizeNotes(p, alle, { step: 120, origin: 7, swing: 0.5, strength: 0.8, ends: true, repeats: true })),
    grooveOf: dauer(() => grooveOf(p, 120)),
    applyGroove: dauer(() => applyGroove(p, alle, groove, { timing: 1, velocity: 1, origin: 0, repeats: true })),
    humanize: dauer(() => humanizeNotes(p, alle, { ticks: 10, velocity: 10, length: 10, seed: 1 })),
  }
  for (const [name, ms] of Object.entries(zeiten)) expect(ms, name).toBeLessThan(16)
})
