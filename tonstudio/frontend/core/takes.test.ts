// Gespieltes mit Uhrzeit → Songstellen. Die Zeitachse ist die echte der Wiedergabe.
import { describe, expect, it } from "vitest"
import { Timeline, type Loop, type Span } from "../engine/timeline"
import type { PlayEvent } from "../studio/record/playEvents"
import type { TempoPoint } from "../types"
import { logSpans } from "./spanLog"
import { clipRound, takeOf, type Take } from "./takes"
import { tempoClock } from "./time"

/** Der Song beginnt zur Uhrzeit 10, bei 120 BPM hat eine Sekunde 960 Ticks. */
const T0 = 10
const ton = (pitch: number, an: number, aus?: number, velocity = 90): PlayEvent[] =>
  [{ type: "on", pitch, velocity, time: T0 + an }, ...(aus === undefined ? [] : [{ type: "off", pitch, time: T0 + aus } as const])]
const cc = (controller: number, value: number, time: number): PlayEvent => ({ type: "cc", controller, value, time: T0 + time })
const protokoll = (bis: number, loop: Loop | null = null, map: TempoPoint[] = [{ tick: 0, bpm: 120 }], tick = 0): readonly Span[] => {
  const clock = tempoClock(map)
  return logSpans([], new Timeline(T0, clock.toSeconds(tick), clock, loop), T0 + bis)
}
const nimm = (played: PlayEvent[], bis: number, loop: Loop | null = null, map?: TempoPoint[], mehr = {}) =>
  takeOf(played, { spans: protokoll(bis, loop, map), end: T0 + bis, ...mehr })
const noten = (t: Take) => t.rounds.map((r) => r.notes.map((n) => [n.start, n.end, n.pitch]))

describe("Uhrzeit → Songstelle", () => {
  it("Anfang, Länge und Anschlag; gehaltene Taste endet mit der Aufnahme", () => {
    const t = nimm([...ton(60, 0.5, 1), ...ton(64, 1.5)], 2)
    expect(t.rounds).toEqual([{ from: 0, to: 1920, jump: false, events: [], notes: [{ start: 480, end: 960, pitch: 60, velocity: 90 }, { start: 1440, end: 1920, pitch: 64, velocity: 90 }] }])
  })
  it("Tempowechsel mitten in einer Note, aus der Karte und im Lauf geändert", () => {
    // 1 s bei 120 (960 Ticks), danach 60 BPM: 480 Ticks je Sekunde
    expect(noten(nimm(ton(60, 0.5, 2), 3, null, [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }]))).toEqual([[[480, 1440, 60]]])
    const line = new Timeline(T0, 0, tempoClock([{ tick: 0, bpm: 120 }]), null)
    let log = logSpans([], line, T0 + 0.9)
    line.change(T0 + 1, tempoClock([{ tick: 0, bpm: 60 }]), null)
    log = logSpans(log, line, T0 + 3)
    expect(noten(takeOf(ton(60, 0.5, 2), { spans: log, end: T0 + 3 }))).toEqual([[[480, 1440, 60]]])
  })
  it("Rampe: Hin- und Rückweg stimmen auf den Tick", () => {
    const map: TempoPoint[] = [{ tick: 0, bpm: 60, ramp: true }, { tick: 3840, bpm: 180 }]
    const clock = tempoClock(map)
    expect(noten(nimm(ton(60, clock.toSeconds(1000), clock.toSeconds(2500)), 6, null, map))[0]).toEqual([[1000, 2500, 60]])
  })
  it("Loop-Sprung beendet Gehaltenes, jede Runde zählt für sich", () => {
    const t = nimm([...ton(60, 0.5, 2.5), ...ton(62, 2.75, 3), ...ton(64, 4.25, 4.5)], 5, { from: 0, to: 1920 })
    expect(noten(t)).toEqual([[[480, 1920, 60]], [[720, 960, 62]], [[240, 480, 64]]])
    expect(t.rounds.map((r) => [r.from, r.to, r.jump])).toEqual([[0, 1920, false], [0, 1920, true], [0, 960, true]])
  })
  it("kurz vor dem Sprung angeschlagen und gehalten: die Eins der nächsten Runde, ein kurzer Ton bleibt", () => {
    expect(noten(nimm([...ton(60, 1.95, 2.5), ...ton(62, 1.92, 1.98)], 3, { from: 0, to: 1920 }))).toEqual([[[1843, 1901, 62]], [[0, 480, 60]]])
  })
  it("Vorzähler: kurz vor dem Einstieg gehört auf die Eins, früher nicht", () => {
    expect(noten(nimm([...ton(60, -0.06, 0.5), ...ton(62, -0.08, -0.03), ...ton(64, -0.5, 0.4)], 2))).toEqual([[[0, 480, 60], [0, 48, 62]]])
  })
  it("Aufnahme im Lauf begonnen: Was davor anfing, zählt nicht, die Stelle stimmt", () => {
    expect(noten(nimm([...ton(60, 0.95, 1.5), ...ton(62, 1.5, 2)], 3, null, undefined, { start: T0 + 1 }))).toEqual([[[1440, 1920, 62]]])
  })
  it("Ausgleich der Verzögerung rückt alles nach vorn", () => {
    expect(noten(nimm(ton(60, 0.55, 1.05), 2, null, undefined, { delayMs: 50 }))).toEqual([[[480, 960, 60]]])
    expect(noten(nimm(ton(60, 0.03, 0.55), 2, null, undefined, { delayMs: 50 }))).toEqual([[[0, 480, 60]]])
  })
  it("doppelter Anschlag, fremdes Loslassen, Anschlag 0 und kaputte Werte", () => {
    const kaputt = [{ type: "on", pitch: 200, velocity: 1, time: T0 }, { type: "on", pitch: 60, velocity: 90, time: NaN }] as PlayEvent[]
    expect(noten(nimm([...kaputt, { type: "off", pitch: 50, time: T0 }, ...ton(60, 0.5), ...ton(60, 1), ...ton(60, 1.5, undefined, 0)], 2))).toEqual([[[480, 960, 60], [960, 1440, 60]]])
  })
  it("Springen im Lauf beginnt eine neue Runde ohne Loop", () => {
    const clock = tempoClock([{ tick: 0, bpm: 120 }])
    let log = logSpans([], new Timeline(T0, 0, clock, null), T0 + 1)
    log = logSpans(log, new Timeline(T0 + 1.1, 8, clock, null), T0 + 2.1)
    const t = takeOf([...ton(60, 0.5, 1.6), ...ton(62, 1.6, 2)], { spans: logSpans(log, null, T0 + 2.1), end: T0 + 5 })
    expect(t.rounds.map((r) => [r.from, r.to, r.jump, r.notes.map((n) => [n.start, n.end])])).toEqual([[0, 1056, false, [[480, 1056]]], [7680, 8640, false, [[8160, 8544]]]])
  })
})

describe("Regler", () => {
  it("Pedal und Rad enden mit der Runde, das gehaltene Pedal gilt in der nächsten weiter", () => {
    const t = nimm([cc(64, 127, 0.5), { type: "bend", value: 9000, time: T0 + 1 }, { type: "bend", value: 8192, time: T0 + 1.5 }, ...ton(60, 2.5, 3), cc(64, 0, 3)], 4, { from: 0, to: 1920 })
    expect(t.rounds.map((r) => r.events)).toEqual([
      [[480, "cc", 64, 127], [960, "bend", 9000], [1440, "bend", 8192], [1919, "cc", 64, 0]], [[0, "cc", 64, 127], [960, "cc", 64, 0]]])
  })
  it("im Vorzähler verstellt gilt ab der Eins, je Tick zählt der letzte Wert, Bankwahl fehlt", () => {
    const t = nimm([cc(1, 50, -1), cc(0, 3, 0.5), cc(1, 60, 1), cc(1, 70, 1.0001), ...ton(60, 1, 1.5)], 2)
    expect(t.rounds[0].events).toEqual([[0, "cc", 1, 50], [960, "cc", 1, 70]])
  })
  it("nichts gespielt: Runden ohne Inhalt, auch wenn das Pedal noch unten ist", () => {
    const t = nimm([cc(64, 127, 0.5)], 5, { from: 0, to: 1920 })
    expect(t.rounds.map((r) => r.events.length)).toEqual([2, 0, 0])
  })
  it("Ausschnitt: nur was darin beginnt, am Ausstieg endet es", () => {
    const [r] = nimm([...ton(60, 0.4, 0.7), ...ton(62, 0.6, 2), cc(64, 127, 0.2), cc(1, 9, 0.3)], 3).rounds
    expect(clipRound(r, { from: 480, to: 960 })).toMatchObject({ from: 480, to: 960, notes: [{ start: 576, end: 960, pitch: 62 }], events: [[480, "cc", 64, 127], [959, "cc", 64, 0]] })
    expect(clipRound(r, { from: 1920, to: 2400 })).toBeNull()
  })
})
