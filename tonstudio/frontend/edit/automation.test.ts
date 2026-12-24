import { describe, expect, it } from "vitest"
import type { Song } from "../types"
import { addCurve, clearRange, curveOf, deletePoints, drawStroke, knobValue, movePoints, removeCurve, setPoint, switchCurve, toggleHold, valueAt, type AutomationOwner } from "./automation"
import type { AutomationParam, AutomationPoint } from "./automationModel"
import { curvesEnd } from "./automationLine"
import { LIMITS, MAX_TICK } from "./limits"

const pt = (tick: number, value: number, hold = false): AutomationPoint => ({ tick, value, ...(hold && { hold: true as const }) })
const PAN = { param: "pan" as const, on: true, points: [pt(0, 0)] }
const song = (points?: AutomationPoint[]) => ({
  tracks: [{ id: "t1", kind: "audio", gain_db: -6, pan: 0.25, sends: { echo: 0.3 }, clips: [], automation: [...(points ? [{ param: "gain_db", on: true, points }] : []), PAN] }, { id: "t2", kind: "audio", clips: [], automation: [] }],
  groups: [{ id: "g1", name: "G", effects: { filter: { on: true, type: "lowpass", freq: 300, q: 2 } } }], patterns: {}, sections: [], chords: [], tempo_map: [], signature_map: [], master: { gain_db: -2, loudness_lufs: -14 },
}) as unknown as Song
const [T, G, M]: AutomationOwner[] = [{ kind: "track", id: "t1" }, { kind: "group", id: "g1" }, { kind: "master" }]
const GAIN = "gain_db" as const
const points = (s: Song, owner = T, param: AutomationParam = GAIN) => curveOf(s, owner, param)?.points
const KURVE = [pt(0, -10), pt(100, 0, true), pt(200, -20), pt(300, -20)]

describe("Wert an einer Stelle", () => {
  it("davor der erste, dazwischen gerade, gehalten bis zum nächsten, danach der letzte", () => {
    const k = [pt(100, -10), pt(200, 0, true), pt(300, -20), pt(400, -30)]
    expect([0, 100, 150, 200, 299, 299.9, 300, 350, 400, 9999].map((t) => valueAt(k, t, GAIN))).toEqual([-10, -10, -5, 0, 0, 0, -20, -25, -30, -30])
    expect(valueAt([], 5, GAIN)).toBeNaN()
  })
  it("Frequenzen, Zeiten und Verhältnisse laufen wie ihr Regler: je Strecke gleich viele Oktaven", () => {
    const k = [pt(0, 100), pt(200, 10000), pt(300, 100, true), pt(400, 400)]
    for (const [tick, hz] of [[0, 100], [50, 316.228], [100, 1000], [200, 10000], [250, 1000], [399, 100], [400, 400]]) expect(valueAt(k, tick, "effects.filter.freq")).toBeCloseTo(hz, 2)
    expect(valueAt([pt(0, 1), pt(100, 16)], 50, "effects.compressor.ratio")).toBeCloseTo(4, 9)
    expect(valueAt([pt(0, 0), pt(100, 1)], 50, "sends.echo")).toBe(0.5)
  })
})

describe("Kurven", () => {
  it("anlegen: Der erste Punkt steht, wo der Regler steht, an Spur, Gruppe und Summe", () => {
    expect(curveOf(addCurve(song(), T, GAIN), T, GAIN)).toEqual({ param: GAIN, on: true, points: [pt(0, -6)] })
    expect(points(addCurve(song(), T, "sends.echo", 480), T, "sends.echo")).toEqual([pt(480, 0.3)])
    expect(["effects.filter.freq", "effects.eq.high.freq", "gain_db", "sends.reverb"].map((p) => knobValue(song(), G, p as AutomationParam))).toEqual([300, 8000, 0, 0])
    expect(addCurve(song(), M, GAIN).master.automation).toEqual([{ param: GAIN, on: true, points: [pt(0, -2)] }])
    const s = song(KURVE)
    for (const same of [addCurve(s, T, GAIN), addCurve(s, M, "pan"), addCurve(s, T, "mute" as never), addCurve(s, { kind: "track", id: "weg" }, GAIN), addCurve(s, G, "pan", NaN)]) expect(same).toBe(s)
  })
  it("entfernen und schalten; an Gruppe und Summe verschwindet das leere Feld, an der Spur bleibt eine leere Liste", () => {
    for (const owner of [G, M]) expect(removeCurve(addCurve(song(), owner, GAIN), owner, GAIN)).toEqual(song())
    expect(removeCurve(song(), T, "pan").tracks[0].automation).toEqual([])
    const s = song(KURVE), aus = switchCurve(s, T, GAIN, false)
    expect([curveOf(aus, T, GAIN)!.on, points(aus) === points(s), aus.tracks[1] === s.tracks[1], curveOf(aus, T, "pan") === PAN]).toEqual([false, true, true, true])
    expect([switchCurve(s, T, GAIN, true), removeCurve(s, G, GAIN)].every((x) => x === s)).toBe(true)
  })
})

describe("Punkte", () => {
  it("setzen: neu, ändern, begrenzt, im gehaltenen Stück gehalten, ohne Kurve mit Anfang am Regler", () => {
    const s = song(KURVE)
    expect(points(setPoint(s, T, GAIN, 50.4, 99))![1]).toEqual(pt(50, 24))
    expect(points(setPoint(s, T, GAIN, 150, -3))![2]).toEqual(pt(150, -3, true))
    expect(points(setPoint(s, T, GAIN, 100, -3))![1]).toEqual(pt(100, -3, true))
    expect(points(setPoint(s, T, GAIN, 50, -3))![0]).toBe(KURVE[0])
    expect(points(setPoint(song(), T, GAIN, 960, 0))).toEqual([pt(0, -6), pt(960, 0)])
    expect(points(setPoint(song(), M, GAIN, 0, 1), M)).toEqual([pt(0, 1)])
    expect([setPoint(s, T, GAIN, 0, -10), setPoint(s, T, GAIN, NaN, 0), setPoint(s, T, GAIN, 0, NaN)].every((x) => x === s)).toBe(true)
  })
  it("mehrere verschieben: Form bleibt, an der Grenze halten alle an, Getroffene werden ersetzt", () => {
    const s = song(KURVE)
    expect(points(movePoints(s, T, GAIN, [100, 200], { ticks: 50, value: 2 }))).toEqual([pt(0, -10), pt(150, 2, true), pt(250, -18), pt(300, -20)])
    expect(points(movePoints(s, T, GAIN, [100, 200], { ticks: -900, value: 90 }))).toEqual([pt(0, 24, true), pt(100, 4), pt(300, -20)])
    expect(points(movePoints(s, T, GAIN, [300], { ticks: Infinity }))![3]).toBe(KURVE[3])
    expect(points(movePoints(s, T, GAIN, [300], { ticks: 2 * MAX_TICK }))![3].tick).toBe(MAX_TICK)
    expect(points(movePoints(s, T, GAIN, [200], { ticks: 100 }))).toEqual([KURVE[0], KURVE[1], pt(300, -20)])
    expect([movePoints(s, T, GAIN, [5], { ticks: 9 }), movePoints(s, T, GAIN, [0], { ticks: -5 })].every((x) => x === s)).toBe(true)
  })
  it("löschen, mit dem letzten Punkt geht die Kurve", () => {
    const s = song(KURVE)
    expect(points(deletePoints(s, T, GAIN, [100, 300, 7]))).toEqual([KURVE[0], KURVE[2]])
    expect(deletePoints(s, T, GAIN, [0, 100, 200, 300])).toEqual(song())
    expect(deletePoints(s, T, GAIN, [7])).toBe(s)
  })
  it("Halten umschalten: erst alle an, dann alle aus", () => {
    const s = song(KURVE), an = toggleHold(s, T, GAIN, [0, 100])
    expect(points(an)!.map((p) => !!p.hold)).toEqual([true, true, false, false]); expect(points(an)![1]).toBe(KURVE[1])
    expect(points(toggleHold(an, T, GAIN, [0, 100]))!.map((p) => "hold" in p)).toEqual([false, false, false, false])
    expect(toggleHold(s, T, GAIN, [7])).toBe(s)
  })
})

/** Außerhalb von `from` bis `to` gilt derselbe Wert wie vorher. */
function aussenGleich(vorher: Song, nachher: Song, from: number, to: number, param: AutomationParam = GAIN) {
  for (let t = 0; t < 420; t++) if (t < from || t >= to) expect(valueAt(points(nachher, T, param)!, t, param), `Tick ${t}`).toBeCloseTo(valueAt(points(vorher, T, param)!, t, param), 4)
}
describe("Bereiche", () => {
  it("leeren ändert nur den Bereich, überall geschnitten", () => {
    const s = song(KURVE)
    for (const [from, to] of [[0, 150], [50, 150], [100, 101], [90, 250], [150, 350], [200, 301], [100, 300]]) {
      const n = clearRange(s, T, GAIN, from, to)
      aussenGleich(s, n, from, to)
      expect(points(n)!.filter((p) => p.tick >= from && p.tick < to)).toEqual([])
    }
    expect(clearRange(s, T, GAIN, 0, Infinity)).toEqual(song())
    expect(clearRange(s, T, GAIN, 110, 190)).toBe(s)
  })
  it("auch bei einer Filterfahrt ändert ein Strich oder eine Lücke außerhalb nichts", () => {
    const FREQ = "effects.filter.freq" as const
    const s = drawStroke(drawStroke(song(), T, FREQ, [{ tick: 0, value: 80 }]), T, FREQ, [{ tick: 400, value: 12000 }])
    expect(valueAt(points(s, T, FREQ)!, 400, FREQ)).toBe(12000)
    const fahrt = movePoints(setPoint(setPoint(song(), T, FREQ, 0, 80), T, FREQ, 400, 12000), T, FREQ, [], {})
    aussenGleich(fahrt, drawStroke(fahrt, T, FREQ, [{ tick: 120, value: 5000 }, { tick: 180, value: 200 }]), 120, 181, FREQ)
    const mitte = setPoint(fahrt, T, FREQ, 200, 300)
    aussenGleich(mitte, clearRange(mitte, T, FREQ, 150, 250), 150, 250, FREQ)
  })
  it("ein Strich ersetzt nur, was unter ihm liegt, wird ausgedünnt und ist beim zweiten Mal wirkungslos", () => {
    const s = song(KURVE)
    for (const [from, to] of [[0, 60], [30, 130], [120, 180], [150, 260], [250, 400]]) {
      const strich = Array.from({ length: to - from + 1 }, (_, i) => ({ tick: from + i, value: -40 + i / 10 }))
      const n = drawStroke(s, T, GAIN, strich.toReversed())
      aussenGleich(s, n, from, to + 1)
      expect(points(n)!.filter((p) => p.tick >= from && p.tick <= to)).toHaveLength(2)
      for (const { tick, value } of strich) expect(valueAt(points(n)!, tick, GAIN)).toBeCloseTo(value, 2)
      expect(drawStroke(n, T, GAIN, strich)).toBe(n)
    }
    expect(drawStroke(s, T, GAIN, [{ tick: NaN, value: 1 }])).toBe(s)
  })
  it("ausgedünnt bleibt die Form: höchstens 0,4 % des Reglerwegs daneben", () => {
    const strich = Array.from({ length: 2000 }, (_, tick) => ({ tick, value: -18 + 40 * Math.sin(tick / 200) }))
    const n = points(drawStroke(song(), T, GAIN, strich))!
    expect(n.length).toBeLessThan(120)
    for (const { tick, value } of strich) expect(Math.abs(valueAt(n, tick, GAIN) - Math.min(24, Math.max(-60, value)))).toBeLessThan(0.35)
  })
  it("mehr Punkte als erlaubt gehen mit einer Meldung nicht hinein", () => {
    const voll = Array.from({ length: LIMITS.curve }, (_, i) => pt(i * 2, 0))
    expect(() => setPoint(song(voll), T, GAIN, 1, 0)).toThrow("10.000 Punkte")
  })
})

it("Ende der Bewegung: Was am Schluss stillsteht oder ausgeschaltet ist, zählt nicht", () => {
  expect([curvesEnd(song()), curvesEnd(song(KURVE)), curvesEnd(song([...KURVE, pt(400, 0)])), curvesEnd(switchCurve(song(KURVE), T, GAIN, false))]).toEqual([0, 200, 400, 0])
  expect(curvesEnd(setPoint(song(), M, GAIN, 960, 3))).toBe(960)
})
