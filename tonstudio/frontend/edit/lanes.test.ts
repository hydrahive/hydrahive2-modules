import { describe, expect, it } from "vitest"
import { stateAt } from "../core/chase"
import { seededRandom } from "../core/random"
import type { MidiEvent, Note, Pattern, Song } from "../types"
import {
  changeVelocity, drawLane, drawPedal, drawVelocity, eraseEvents, eventsWithin, eventValue, highestValue, isLane, isSwitch, laneEvents, moveEvents,
  PEDAL, setVelocity, standardValue, thinLane, valueAt, withEvents, type LaneKind, type LaneOptions,
} from "./lanes"
import { LIMITS } from "./limits"
import { cellsOf, type Stroke } from "./stroke"

const muster = (notes: Note[], events: MidiEvent[] = [], length = 1920): Pattern =>
  ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
const p = (tick: number, value: number) => ({ tick, value })

describe("Anschlag", () => {
  const extra = { p: 0.5 }
  const a: Note = [0, 100, 60, 20], b: Note = [480, 100, 62, 60, extra], c: Note = [960, 100, 64, 120]
  const m = muster([a, b, c])
  const staerken = (notes: readonly Note[]) => notes.map((x) => x[3])

  it("setzen: nur gewählte, 1–127, Zusatz und Auswahl bleiben an der Note", () => {
    const e = setVelocity(m, new Set([b]), 300)
    expect([staerken(e.notes), e.notes[0] === a, e.notes[2] === c, e.notes[1][4] === extra]).toEqual([[20, 127, 120], true, true, true])
    expect([...e.chosen]).toEqual([e.notes[1]])
    expect(staerken(setVelocity(m, new Set([b]), -5).notes)).toEqual([20, 1, 120])
  })
  it("ändern: Die Abstände bleiben auch am Rand", () => {
    const alle = new Set(m.notes)
    expect(staerken(changeVelocity(m, alle, 5).notes)).toEqual([25, 65, 125])
    expect(staerken(changeVelocity(m, alle, 50).notes)).toEqual([27, 67, 127])
    expect(staerken(changeVelocity(m, alle, -50).notes)).toEqual([1, 41, 101])
  })
  it("nichts geändert ist dieselbe Liste", () => {
    for (const e of [setVelocity(m, new Set([b]), 60), setVelocity(m, new Set([b]), NaN), changeVelocity(m, new Set(), 9), changeVelocity(m, new Set([a]), NaN),
      drawVelocity(m, null, { kind: "point", ...p(300, 9) }, { step: 120 }), drawVelocity(m, null, { kind: "free", points: [] })]) expect(e.notes).toBe(m.notes)
  })
  it("zeichnen: ohne Auswahl alle Noten im Bereich, sonst nur gewählte", () => {
    const linie = { kind: "line", from: p(0, 10), to: p(960, 110) } as const
    const ohne = drawVelocity(m, null, linie)
    expect([staerken(ohne.notes), ohne.chosen.size]).toEqual([[10, 60, 110], 0])
    expect(ohne.notes[1]).toBe(b)
    const mit = drawVelocity(m, new Set([c]), linie)
    expect([staerken(mit.notes), [...mit.chosen][0] === mit.notes[2]]).toEqual([[20, 60, 110], true])
    expect(staerken(drawVelocity(m, null, { ...linie, kind: "curve", bend: 1 }).notes)).toEqual([10, 16, 110])
    expect(staerken(drawVelocity(m, null, { kind: "line", from: p(100, 1), to: p(500, 1) }).notes)).toEqual([20, 1, 120])
  })
  it("ein Punkt trifft den ganzen Akkord im Rasterfeld", () => {
    const akkord = muster([[482, 9, 60, 50], [490, 9, 64, 70], [600, 9, 67, 70]])
    expect(staerken(drawVelocity(akkord, null, { kind: "point", ...p(500, 99) }, { step: 120 }).notes)).toEqual([99, 99, 70])
  })
})

const VOL: LaneKind = { type: "cc", controller: 7 }, AUSDRUCK: LaneKind = { type: "cc", controller: 11 }, RAD: LaneKind = { type: "bend" }
const vol = (tick: number, wert: number): MidiEvent => [tick, "cc", 7, wert]
const pedal = (tick: number, wert: number): MidiEvent => [tick, "cc", 64, wert]
const zurueck = (tick: number): MidiEvent => [tick, "cc", 121, 0]
const regler = (events: MidiEvent[], length = 100) => muster([], events, length)
const linie = (a: [number, number], b: [number, number]): Stroke => ({ kind: "line", from: p(...a), to: p(...b) })
const malen = (events: MidiEvent[], stroke: Stroke, lane = VOL, o: LaneOptions = {}, length = 100) =>
  drawLane(regler(events, length), lane, stroke, { step: 10, ...o }).events

describe("Leiste lesen", () => {
  it("Standardwerte, bis etwas eingestellt ist", () => {
    const leer = regler([])
    expect([VOL, AUSDRUCK, PEDAL, { type: "cc", controller: 1 } as const, RAD].map((l) => valueAt(leer, l, 50))).toEqual([100, 127, 0, 0, 8192])
    expect(valueAt(leer, VOL, 50, 33)).toBe(33)
  })
  it("der letzte Wert zählt, auch auf demselben Tick und in unsortierten Listen", () => {
    const m = regler([vol(50, 5), vol(10, 1), vol(10, 2)])
    expect([0, 10, 49, 50].map((t) => valueAt(m, VOL, t))).toEqual([100, 2, 2, 5])
    expect(laneEvents(m, VOL).map(eventValue)).toEqual([1, 2, 5])
  })
  it("„Regler zurücksetzen“ stellt Ausdruck, Pedal und Rad zurück, die Lautstärke nicht", () => {
    const m = regler([vol(0, 5), [0, "cc", 11, 6], pedal(0, 127), [0, "bend", 0], zurueck(10)])
    expect([VOL, AUSDRUCK, PEDAL, RAD].map((l) => valueAt(m, l, 10))).toEqual([5, 127, 0, 8192])
  })
  it("Bankwahl und (N)RPN sind keine Leiste", () => {
    const m = regler([[0, "cc", 0, 5], [0, "cc", 101, 0], [0, "cc", 6, 12]])
    for (const controller of [0, 6, 32, 101, 121]) {
      const l: LaneKind = { type: "cc", controller }
      expect([isLane(l), laneEvents(m, l), drawLane(m, l, linie([0, 0], [50, 90]), { step: 10 }).events === m.events]).toEqual([false, [], true])
    }
  })
})

describe("Zeichnen", () => {
  it("Linie, dahinter gilt der alte Wert", () => {
    expect(malen([vol(0, 80), vol(25, 1), vol(60, 9)], linie([10, 10], [39, 30]))).toEqual([vol(0, 80), vol(10, 10), vol(20, 20), vol(30, 30), vol(40, 1), vol(60, 9)])
    expect(malen([], linie([10, 10], [10, 10]))).toEqual([vol(10, 10), vol(20, 100)])
    expect(malen([], linie([10, 10], [10, 10]), VOL, { before: 70 })).toEqual([vol(10, 10), vol(20, 70)])
  })
  it("steht direkt dahinter schon ein Wert, genügt der", () => {
    const e = vol(20, 55)
    const nach = malen([e], linie([10, 10], [10, 10]))
    expect([nach, nach[1] === e]).toEqual([[vol(10, 10), e], true])
  })
  it("gleiche Werte stehen nur einmal da, Kurven biegen", () => {
    expect(malen([], linie([0, 50], [49, 50]))).toEqual([vol(0, 50), vol(50, 100)])
    expect(malen([], { kind: "curve", from: p(0, 0), to: p(40, 100), bend: 1 }).map(eventValue)).toEqual([0, 6, 32, 100])
    expect(malen([], { kind: "curve", from: p(0, 0), to: p(40, 100), bend: -1 }).map(eventValue)).toEqual([0, 68, 94, 100])
  })
  it("Pattern-Anfang und -Ende: außerhalb wird abgeschnitten, ein Ausblenden bleibt stehen", () => {
    expect(malen([], linie([-20, 0], [19, 30]))).toEqual([vol(0, 20), vol(10, 30), vol(20, 100)])
    expect(malen([vol(0, 90)], linie([80, 40], [130, 90]))).toEqual([vol(0, 90), vol(80, 40), vol(90, 50)])
    expect(malen([], linie([200, 1], [300, 2]))).toEqual([])
  })
  it("wiederholt sich der Block, steht am letzten Tick der alte Wert, außer die Runde beginnt mit einem eigenen", () => {
    expect(malen([vol(5, 90)], linie([80, 40], [99, 0]), VOL, { repeats: true })).toEqual([vol(5, 90), vol(80, 40), vol(90, 0), vol(99, 90)])
    expect(malen([vol(0, 90)], linie([80, 40], [99, 0]), VOL, { repeats: true })).toEqual([vol(0, 90), vol(80, 40), vol(90, 0)])
  })
  it("fremde Ereignisse behalten Objekt und Reihenfolge, auch auf demselben Tick", () => {
    const fremd: MidiEvent[] = [[10, "cc", 0, 1], [10, "cc", 32, 2], [10, "program", 5], [20, "bend", 3], [20, "pressure", 9]]
    const nach = malen([fremd[0], vol(10, 3), ...fremd.slice(1)], linie([10, 10], [29, 20]))
    const rest = nach.filter((e) => !(e[1] === "cc" && e[2] === 7))
    expect(rest.every((e, i) => e === fremd[i]) && rest.length === fremd.length).toBe(true)
    expect(nach.map((e) => e[0])).toEqual([10, 10, 10, 10, 20, 20, 20, 30])
  })
  it("nach „Regler zurücksetzen“ steht der gezeichnete Wert noch einmal", () => {
    const m = [zurueck(15), zurueck(15)], a = (t: number, w: number): MidiEvent => [t, "cc", 11, w]
    expect(malen(m, linie([10, 40], [29, 40]), AUSDRUCK)).toEqual([a(10, 40), zurueck(15), zurueck(15), a(15, 40), a(30, 127)])
  })
  it("dasselbe noch einmal zeichnen ist dieselbe Liste, die Auswahl bleibt", () => {
    const m = regler(malen([vol(0, 80)], linie([10, 10], [39, 30])) as MidiEvent[])
    const e = drawLane(m, VOL, linie([10, 10], [39, 30]), { step: 10 })
    expect([e.events === m.events, [...e.chosen]]).toEqual([true, m.events.slice(1, 4)])
    expect(drawLane(m, VOL, { kind: "free", points: [] }, { step: 10 }).events).toBe(m.events)
  })
})

describe("Pedal", () => {
  const druck = (events: MidiEvent[], from: number, to: number, down = true) => drawPedal(regler(events), { from, to, down }).events
  it("drücken und loslassen, von beiden Seiten gezogen", () => {
    expect(druck([], 10, 30)).toEqual([pedal(10, 127), pedal(30, 0)])
    expect(druck([], 30, 10)).toEqual([pedal(10, 127), pedal(30, 0)])
  })
  it("überlappende werden eins, Loslassen teilt", () => {
    const m = [pedal(20, 127), pedal(50, 0)]
    expect(druck(m, 10, 30)).toEqual([pedal(10, 127), pedal(50, 0)])
    expect(druck(m, 40, 70)).toEqual([pedal(20, 127), pedal(70, 0)])
    expect(druck(m, 30, 40, false)).toEqual([pedal(20, 127), pedal(30, 0), pedal(40, 127), pedal(50, 0)])
  })
  it("bis ans Pattern-Ende wird auf dem letzten Tick losgelassen", () => {
    expect(druck([], 60, 200)).toEqual([pedal(60, 127), pedal(99, 0)])
    expect(druck([], 99, 100)).toEqual([])
    expect(druck([], 10, 10)).toEqual([])
    expect(druck([], NaN, 10)).toEqual([])
  })
  it("Zwischenwerte aus Dateien zählen ab 64 als gedrückt, gezeichnet wird nur 0 oder 127", () => {
    expect(druck([pedal(0, 70)], 10, 20)).toEqual([pedal(0, 70)])
    expect(malen([], linie([0, 0], [99, 127]), PEDAL)).toEqual([pedal(0, 0), pedal(50, 127), pedal(99, 0)])
  })
  it("andere Leisten kennen kein Drücken", () => {
    const m = regler([])
    expect(drawPedal(m, { from: 0, to: 9 }, { lane: VOL }).events).toBe(m.events)
  })
})

describe("Bearbeiten", () => {
  const [a, b, c, fremd] = [vol(10, 20), vol(20, 60), vol(30, 120), [20, "program", 3] as MidiEvent]
  const m = regler([a, b, fremd, c])
  it("auswählen nach Zeit und Wert", () => {
    expect([...eventsWithin(m, VOL, { from: 10, to: 30 })]).toEqual([a, b])
    expect([...eventsWithin(m, VOL, { from: 0, to: 99, low: 60, high: 120 })]).toEqual([b, c])
  })
  it("verschieben: Gruppe hält am Rand, getroffene Werte werden ersetzt", () => {
    const e = moveEvents(m, VOL, new Set([a, b]), { ticks: 10, value: -50 })
    expect([e.events, [...e.chosen]]).toEqual([[fremd, vol(20, 0), vol(30, 40)], [vol(20, 0), vol(30, 40)]])
    expect(moveEvents(m, VOL, new Set([a, c]), { ticks: 999, value: 99 }).events).toEqual([b, fremd, vol(79, 27), vol(99, 127)])
    expect(moveEvents(m, VOL, new Set([b]), { value: 1 }).events).toEqual([a, vol(20, 61), fremd, c])
  })
  it("ein Pedal wandert nur in der Zeit", () => {
    const d = pedal(5, 127)
    expect(moveEvents(regler([d]), PEDAL, new Set([d]), { ticks: 3, value: -90 }).events).toEqual([pedal(8, 127)])
  })
  it("löschen", () => expect(eraseEvents(m, VOL, new Set([b, fremd])).events).toEqual([a, fremd, c]))
  it("ausdünnen: Abweichung höchstens wie erlaubt, letzter Wert und Grundstellung genau", () => {
    const rad = (t: number, w: number): MidiEvent => [t, "bend", w]
    const m2 = regler([rad(0, 8192), rad(1, 8200), rad(2, 8300), rad(3, 8250), rad(4, 8192), rad(5, 9000), rad(6, 9010)])
    expect(thinLane(m2, RAD, 64).events).toEqual([rad(0, 8192), rad(2, 8300), rad(4, 8192), rad(5, 9000), rad(6, 9010)])
    const nur = new Set([m2.events[1]])
    expect(thinLane(m2, RAD, 9999, nur).events).toEqual(m2.events.filter((_, i) => i !== 1))
    expect(thinLane(regler([vol(0, 5), vol(3, 5), vol(4, 1), vol(4, 6)]), VOL, 0).events).toEqual([vol(0, 5), vol(4, 6)])
    expect(thinLane(regler([pedal(0, 70), pedal(5, 127), pedal(9, 3)]), PEDAL, 127).events).toEqual([pedal(0, 70), pedal(9, 3)])
  })
  it("nichts geändert ist dieselbe Liste", () => {
    for (const e of [moveEvents(m, VOL, new Set([a]), {}), moveEvents(m, VOL, new Set([fremd]), { ticks: 5 }), moveEvents(m, VOL, new Set([a]), { ticks: NaN, value: -0.2 }),
      eraseEvents(m, VOL, new Set([fremd])), thinLane(m, VOL, 0)]) expect(e.events).toBe(m.events)
  })
  it("withEvents: andere Patterns bleiben, zu viele Ereignisse werden abgelehnt", () => {
    const s = { patterns: { p: m, q: regler([]) }, tracks: [{ kind: "midi", parts: [{ pattern_id: "p" }] }], sections: [], chords: [], tempo_map: [], signature_map: [] } as unknown as Song
    const n = withEvents(s, "p", [a])
    expect([n.patterns.p.events, n.patterns.q === s.patterns.q, s.patterns.p.events.length]).toEqual([[a], true, 4])
    expect([withEvents(s, "p", m.events) === s, withEvents(s, "fehlt", []) === s]).toEqual([true, true])
    expect(() => withEvents(s, "p", new Array(LIMITS.events + 1).fill(a))).toThrow("Regler")
  })
})

describe("Zufall", () => {
  const w = seededRandom(5), bis = (n: number) => Math.floor(w() * n)
  const LEISTEN: LaneKind[] = [VOL, AUSDRUCK, PEDAL, RAD, { type: "pressure" }]
  const LEN = 60
  const ereignis = (): MidiEvent => {
    const t = bis(LEN), l = LEISTEN[bis(5)]
    if (bis(8) === 0) return bis(2) ? zurueck(t) : [t, "program", bis(128)]
    return l.type === "cc" ? [t, "cc", l.controller, bis(128)] : [t, l.type, bis(highestValue(l) + 1)]
  }
  const zufallsmuster = () => regler(Array.from({ length: bis(25) }, ereignis).sort((a, b) => a[0] - b[0]), LEN)
  /** Stand je Tick, unabhängig gerechnet: mit dem Code, der beim Einstieg mitten im Song gilt */
  const verlauf = (m: Pattern, l: LaneKind) => {
    const flach = m.events.map((event) => ({ time: event[0], type: "event" as const, event }))
    return Array.from({ length: LEN }, (_, t) => {
      const e = stateAt(flach, t + 0.5).find((x) => x[1] === l.type && (l.type !== "cc" || x[2] === l.controller))
      return e ? eventValue(e) : standardValue(l)
    })
  }
  const passt = (l: LaneKind, wert: number) => (isSwitch(l) ? (wert >= 64 ? 127 : 0) : Math.min(highestValue(l), Math.max(0, Math.round(wert))))
  /** Schalter zählen nur als gedrückt oder losgelassen: 48 aus einer Datei ist schon losgelassen. */
  const stand = (m: Pattern, l: LaneKind) => verlauf(m, l).map((wert) => (isSwitch(l) ? passt(l, wert) : wert))
  const fremde = (m: Pattern, l: LaneKind) => m.events.filter((e) => !laneEvents(m, l).includes(e))
  const pruefe = (m: Pattern, events: readonly MidiEvent[], l: LaneKind) => {
    const n = { ...m, events: [...events] }
    const [vor, nach] = [fremde(m, l), fremde(n, l)]
    expect(nach.length === vor.length && nach.every((e, i) => e === vor[i])).toBe(true)
    expect(events.every((e, i) => e[0] >= 0 && e[0] < LEN && (i === 0 || events[i - 1][0] <= e[0]))).toBe(true)
    expect(laneEvents(n, l).every((e) => Number.isInteger(eventValue(e)) && eventValue(e) >= 0 && eventValue(e) <= highestValue(l))).toBe(true)
    return n
  }

  it("gezeichnet gilt im Bereich die Form, davor und dahinter der alte Stand (1.000 Fälle)", () => {
    for (let i = 0; i < 1000; i++) {
      const l = LEISTEN[bis(5)], m = zufallsmuster(), punkt = () => p(w() * 90 - 15, w() * highestValue(l) * 1.2 - 10)
      const form: Stroke = [
        { kind: "point", ...punkt() } as const, { kind: "free", points: [punkt(), punkt(), punkt()] } as const,
        { kind: "line", from: punkt(), to: punkt() } as const, { kind: "curve", from: punkt(), to: punkt(), bend: w() * 2 - 1 } as const][bis(4)]
      const o = { step: [1, 4, 20 / 3, 15][bis(4)], origin: bis(30), repeats: bis(2) === 0 }
      const e = drawLane(m, l, form, o), n = pruefe(m, e.events, l)
      const zellen = cellsOf(form, o.step, o.origin)!, [alt, neu] = [stand(m, l), stand(n, l)]
      const am = `Fall ${i}: ${JSON.stringify({ l, form, o, events: m.events })}`
      const bisEnde = zellen.startOf(zellen.values.length) >= LEN
      neu.forEach((wert, t) => {
        const k = zellen.indexOf(t), drin = k >= 0 && k < zellen.values.length
        const soll = drin ? passt(l, zellen.values[k]) : alt[t]
        // Am letzten Tick darf statt der Form wieder der alte Stand stehen.
        const erlaubt = t === LEN - 1 && bisEnde ? [soll, alt[t]] : [soll]
        expect(erlaubt.includes(wert), `Tick ${t}, ${wert} statt ${soll}, ${am}`).toBe(true)
      })
      if (isSwitch(l) && bisEnde) expect(neu[LEN - 1], am).toBe(alt[LEN - 1])
      expect([...e.chosen].every((x) => e.events.includes(x)), am).toBe(true)
      expect(drawLane(n, l, form, o).events, am).toEqual(n.events)
    }
  })
  it("verschieben, löschen und ausdünnen halten die Grenzen ein (600 Fälle)", () => {
    for (let i = 0; i < 600; i++) {
      const l = LEISTEN[bis(5)], m = zufallsmuster(), wahl = new Set(m.events.filter(() => bis(2) === 0))
      const weit = bis(40), v = moveEvents(m, l, wahl, { ticks: bis(100) - 50, value: bis(200) - 100 })
      pruefe(m, v.events, l)
      pruefe(m, eraseEvents(m, l, wahl).events, l)
      const [alt, neu] = [stand(m, l), stand(pruefe(m, thinLane(m, l, weit).events, l), l)]
      const erlaubt = isSwitch(l) ? 0 : weit
      neu.forEach((wert, t) => expect(Math.abs(wert - alt[t])).toBeLessThanOrEqual(erlaubt))
      expect(neu[LEN - 1]).toBe(alt[LEN - 1])
    }
  })
})

it("15.000 Ereignisse in unter 16 ms je Aufruf", () => {
  const w = seededRandom(3), length = 1920 * 200, bis = (n: number) => Math.floor(w() * n)
  const events = Array.from({ length: 15_000 }, (): MidiEvent => [bis(length), "cc", [7, 7, 11, 64][bis(4)], bis(128)]).sort((a, b) => a[0] - b[0])
  const m = muster(Array.from({ length: 15_000 }, (): Note => [bis(length), 100, 60, 1 + bis(127)]), events, length)
  const alle = new Set(events), ganz = linie([0, 0], [length, 127])
  // Der schnellste von zehn Läufen: Gemessen wird die Rechnung, nicht was sonst auf dem Rechner läuft.
  const dauer = (lauf: () => unknown) => Math.min(...Array.from({ length: 10 }, () => {
    const von = performance.now()
    lauf()
    return performance.now() - von
  }))
  const zeiten = {
    drawVelocity: dauer(() => drawVelocity(m, null, ganz)),
    drawLane: dauer(() => drawLane(m, VOL, ganz, { step: 30 })),
    drawPedal: dauer(() => drawPedal(m, { from: 0, to: length })),
    valueAt: dauer(() => valueAt(m, VOL, length)),
    moveEvents: dauer(() => moveEvents(m, VOL, alle, { ticks: 5, value: 1 })),
    thinLane: dauer(() => thinLane(m, VOL, 5)),
  }
  for (const [name, ms] of Object.entries(zeiten)) expect(ms, name).toBeLessThan(16)
})
