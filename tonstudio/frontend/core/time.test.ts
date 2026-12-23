import { describe, expect, it } from "vitest"
import type { TempoPoint } from "../types"
import { cutTempo, secondsToTicks, tempoAt, tempoClock, tempoIndex, ticksToSeconds } from "./time"

const MAP = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }, { tick: 1440, bpm: 240 }, { tick: 2400, bpm: 90 }]

describe("Zeitrechnung", () => {
  it("rechnet über drei Tempowechsel", () => {
    // 2 Viertel zu 0,5 s, 1 zu 1 s, 2 zu 0,25 s, danach 2/3 s je Viertel
    const expected: [number, number][] = [[0, 0], [480, 0.5], [960, 1], [1200, 1.5], [1440, 2], [2400, 2.5], [2880, 2.5 + 2 / 3]]
    for (const [tick, seconds] of expected) {
      expect(ticksToSeconds(MAP, tick)).toBeCloseTo(seconds, 9)
      expect(secondsToTicks(MAP, seconds)).toBeCloseTo(tick, 6)
    }
  })
  it("kommt hin und zurück beim selben Tick an", () => {
    for (let tick = 0; tick < 5000; tick += 37) expect(Math.round(secondsToTicks(MAP, ticksToSeconds(MAP, tick)))).toBe(tick)
  })
  it("nimmt ohne Karte 120 BPM", () => {
    expect(ticksToSeconds([], 960)).toBe(1)
  })
  it("findet den geltenden Abschnitt", () => {
    expect([0, 1919, 1920].map((t) => tempoIndex([{ tick: 0, bpm: 1 }, { tick: 1920, bpm: 2 }], t))).toEqual([0, 0, 1])
  })
})

/** Rampe von `a` nach `b` über `len` Ticks, ab Tick 960, danach 90 BPM fest */
const rampe = (a: number, b: number, len: number): TempoPoint[] =>
  [{ tick: 0, bpm: 120 }, { tick: 960, bpm: a, ramp: true }, { tick: 960 + len, bpm: b }, { tick: 960 + 2 * len, bpm: 90 }]
/** Gegenprobe ohne die Formel: Gauß-Quadratur über viele kurze Stücke */
function gemessen(a: number, b: number, len: number, bis: number): number {
  const n = 10_000, h = bis / n, g = h / 2 / Math.sqrt(3)
  let sum = 0
  for (let i = 0; i < n; i++) for (const x of [(i + 0.5) * h - g, (i + 0.5) * h + g]) sum += ((h / 2) * 60) / (480 * (a + ((b - a) * x) / len))
  return sum
}

describe("Tempo-Rampe", () => {
  it("stimmt mit der bekannten Lösung: von 60 auf 120 in vier Vierteln sind es 4·ln 2 Sekunden", () => {
    const map: TempoPoint[] = [{ tick: 0, bpm: 60, ramp: true }, { tick: 1920, bpm: 120 }]
    expect(ticksToSeconds(map, 1920)).toBeCloseTo(4 * Math.LN2, 12)
    expect(ticksToSeconds(map, 2400)).toBeCloseTo(4 * Math.LN2 + 0.5, 12)
    expect(secondsToTicks(map, 4 * Math.log(1.5))).toBeCloseTo(960, 9)
  })
  it.each([[60, 180, 7680], [180, 60, 7680], [1, 400, 480], [400, 1, 1920], [100, 100.001, 1920], [100, 100 + 1e-12, 1_000_000], [120, 120, 1920]])(
    "von %d auf %d in %d Ticks: wie gemessen, hin und zurück genau, stetig und steigend", (a, b, len) => {
      const clock = tempoClock(rampe(a, b, len))
      let before = -1
      for (let i = 0; i <= 200; i++) {
        const x = (len * i) / 200
        const s = clock.toSeconds(960 + x)
        expect(Math.abs(s - 1 - gemessen(a, b, len, x))).toBeLessThan(1e-9 * Math.max(1, s))
        expect(Math.abs(clock.toTicks(s) - 960 - x)).toBeLessThan(1e-6)
        expect(s).toBeGreaterThan(before)
        before = s
      }
      // Dahinter geht es ohne Sprung mit festem Tempo weiter
      expect(clock.toSeconds(960 + len + 480) - clock.toSeconds(960 + len)).toBeCloseTo(60 / b, 8)
    })
  it("bei fast gleichem Tempo kommt fast die Zeit des festen Tempos heraus", () => {
    for (const d of [1e-3, 1e-6, 1e-9, 1e-12, 1e-14]) {
      const s = ticksToSeconds(rampe(100, 100 + d, 1920), 2880) - 1
      expect(Math.abs(s - 2.4 * (1 - d / 200))).toBeLessThan(1e-10)
    }
  })
  it("ohne nächsten Punkt ist es ein Sprung, vor dem Song gilt das Anfangstempo", () => {
    const map: TempoPoint[] = [{ tick: 0, bpm: 60, ramp: true }, { tick: 960, bpm: 120, ramp: true }]
    expect(ticksToSeconds(map, 1920) - ticksToSeconds(map, 960)).toBeCloseTo(1, 12)
    expect([ticksToSeconds(map, -480), secondsToTicks(map, -1)]).toEqual([-1, -480])
    expect(tempoAt(map, 5000)).toBe(120)
  })
  it("ohne Rampe rechnet es bis aufs letzte Bit wie bisher", () => {
    for (let tick = 0; tick < 960; tick += 7) expect(ticksToSeconds([{ tick: 0, bpm: 97.3 }], tick)).toBe(tick * (60 / (97.3 * 480)))
  })
  it("nennt das Tempo an einer Stelle", () => {
    const map = rampe(100, 140, 1920)
    expect([0, 959, 960, 1440, 1920, 2880 - 1e-7, 2880, 4799, 4800].map((t) => tempoAt(map, t))).toEqual([120, 120, 100, 110, 120, 140, 140, 140, 90])
    expect(tempoAt([], 10)).toBe(120)
    // Steigung der Zeit und Tempo gehören zusammen
    const clock = tempoClock(map)
    for (const t of [1000, 1700, 2500]) expect(60 / (480 * (clock.toSeconds(t + 0.5) - clock.toSeconds(t - 0.5)))).toBeCloseTo(tempoAt(map, t), 5)
  })
})

describe("Tempokarte schneiden", () => {
  const map = rampe(100, 140, 1920)          // Rampe von 960 bis 2880, 90 BPM ab 4800
  it("mitten in der Rampe beginnt das Stück mit dem Tempo dieser Stelle und läuft gleich weiter", () => {
    const teil = cutTempo(map, 1920)
    expect(teil).toEqual([{ tick: 1920, bpm: 120, ramp: true }, ...map.slice(2)])
    const [ganz, stueck] = [tempoClock(map), tempoClock(teil.map((p) => ({ ...p, tick: p.tick - 1920 })))]
    for (let t = 1920; t < 6000; t += 113) expect(stueck.toSeconds(t - 1920)).toBeCloseTo(ganz.toSeconds(t) - ganz.toSeconds(1920), 10)
  })
  it("endet das Stück in der Rampe, läuft sie nicht auf das zu, was danach folgt", () => {
    const teil = cutTempo(map, 0, 1920)
    expect(teil).toEqual([map[0], map[1], { tick: 1919, bpm: tempoAt(map, 1919) }])
    const [ganz, stueck] = [tempoClock(map), tempoClock([...teil, { tick: 1920, bpm: 33 }])]
    for (let t = 0; t <= 1920; t += 60) expect(Math.abs(stueck.toSeconds(t) - ganz.toSeconds(t))).toBeLessThan(1e-6)
    // Auch genau am Ziel der Rampe fehlt dem Stück sonst ihr Endtempo
    expect(cutTempo(map, 960, 2880)).toEqual([map[1], { tick: 2879, bpm: tempoAt(map, 2879) }])
  })
  it("ohne Rampe wie bisher, und Grenzfälle", () => {
    expect(cutTempo(map, 0)).toEqual(map)
    expect(cutTempo(map, 0)[1]).toBe(map[1])
    expect(cutTempo(MAP, 1000, 2400)).toEqual([{ tick: 1000, bpm: 60 }, MAP[2]])
    expect(cutTempo(map, 1920, 1921)).toEqual([{ tick: 1920, bpm: 120 }])
    // Rampe am letzten Punkt der Karte: Sie hat kein Ziel und bekommt durch den Schnitt keins
    expect(cutTempo([{ tick: 0, bpm: 80, ramp: true }], 0, 960)).toEqual([{ tick: 0, bpm: 80 }])
    expect(cutTempo([], 480)).toEqual([{ tick: 480, bpm: 120 }])
  })
})
