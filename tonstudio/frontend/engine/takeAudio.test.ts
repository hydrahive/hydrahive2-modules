import { describe, expect, it } from "vitest"
import { MAX_RECORDING_BYTES, MAX_RECORDING_S } from "../core/recording"
import { logSpans } from "../core/spanLog"
import { tempoClock } from "../core/time"
import { cutTake, takeDelay, type AudioTakeTime, type TapeFacts } from "./takeAudio"
import { Timeline, type Loop } from "./timeline"

const RATE = 48000
/** 120 BPM: 960 Ticks je Sekunde */
const clock = tempoClock([{ tick: 0, bpm: 120 }])
/** Das Band beginnt bei Uhrzeit 8, die Wiedergabe bei 10 */
const band = (sekunden = 60, more: Partial<TapeFacts> = {}): TapeFacts => ({ rate: RATE, width: 3, startFrame: 8 * RATE, frames: sekunden * RATE, gaps: [], ...more })
const lauf = (bis: number, loop: Loop | null = null, second = 0) => logSpans([], new Timeline(10, second, clock, loop), bis)
const zeit = (end: number, more: Partial<AudioTakeTime> = {}): AudioTakeTime => ({ spans: lauf(end), start: 8, end, clock, delay: 0, ...more })
/** Runde, Songstelle, Anfang und Länge auf dem Band in Sekunden */
const kurz = (tape: TapeFacts, t: AudioTakeTime) => cutTake(tape, t).map((p) => [p.round, p.second, p.from / RATE, p.frames / RATE].map((v) => Math.round(v * 1e5) / 1e5))

describe("cutTake", () => {
  it("schneidet den Vorzähler ab", () => {
    expect(kurz(band(), zeit(15))).toEqual([[0, 0, 2, 5]])
  })
  it("beginnt mitten im Lauf an der richtigen Songstelle", () => {
    expect(kurz(band(), zeit(15, { start: 12.5 }))).toEqual([[0, 2.5, 4.5, 2.5]])
  })
  it("gleicht den Versatz aus: später auf dem Band, gleiche Songstelle", () => {
    expect(kurz(band(), zeit(15, { delay: 0.05 }))).toEqual([[0, 0, 2.05, 5]])
    expect(kurz(band(), zeit(15, { delay: -0.05 }))).toEqual([[0, 0, 1.95, 5]])
  })
  it("nennt die Songstelle des Samples, nicht die gerundete", () => {
    const [p] = cutTake(band(), zeit(15, { delay: 0.0123456 }))
    expect(p.second).toBeCloseTo((p.from + 8 * RATE) / RATE - 0.0123456 - 10, 12)
    expect(Math.abs(p.second)).toBeLessThanOrEqual(0.5 / RATE + 1e-12)
  })
  it.each([[48000, 3], [48000, 6], [96000, 3], [96000, 6], [44100, 6]])("teilt so, dass der Server jede Datei nimmt: %i Hz, %i Byte je Sample", (rate, width) => {
    const teile = cutTake({ rate, width, startFrame: 10 * rate, frames: 1200 * rate, gaps: [] }, zeit(1210))
    for (const p of teile) { expect(p.frames * width).toBeLessThanOrEqual(MAX_RECORDING_BYTES); expect(p.frames / rate).toBeLessThanOrEqual(MAX_RECORDING_S) }
    teile.slice(1).forEach((p, i) => { expect(p.from).toBe(teile[i].from + teile[i].frames); expect(p.second).toBeCloseTo(teile[i].second + teile[i].frames / rate, 9) })
    expect(teile.reduce((n, p) => n + p.frames, 0)).toBe(1200 * rate)
  })
  it("beachtet Ein- und Ausstieg", () => {
    const range = { from: 960, to: 2880 }
    expect(kurz(band(), zeit(15, { range, delay: 0.1 }))).toEqual([[0, 1, 3.1, 2]])
    expect(kurz(band(), zeit(12, { range }))).toEqual([[0, 1, 3, 1]])
    expect(kurz(band(), zeit(10.5, { range }))).toEqual([])
  })
  it("macht aus jeder Loop-Runde ein Stück, nahtlos hintereinander", () => {
    const spans = lauf(15, { from: 960, to: 2880 })
    expect(kurz(band(), zeit(15, { spans }))).toEqual([[0, 0, 2, 3], [1, 1, 5, 2]])
    const p = cutTake(band(), zeit(17.3, { spans: lauf(17.3, { from: 960, to: 2880 }), delay: 0.0333333 }))
    expect(p.map((x) => x.round)).toEqual([0, 1, 2, 3])
    p.slice(1).forEach((x, i) => expect(x.from).toBe(p[i].from + p[i].frames))
  })
  it("Loop mit Einstieg: jede Runde nur im Bereich, ohne Nummern zu überspringen", () => {
    const spans = lauf(16, { from: 1920, to: 3840 }), range = { from: 2880, to: 3840 }
    expect(kurz(band(), zeit(16, { spans, range }))).toEqual([[0, 3, 5, 1], [1, 3, 7, 1]])
  })
  it("Anlauf vor dem Loop ist ein eigenes Stück, sobald der Loop springt", () => {
    const loop = { from: 1920, to: 3840 }          // 2 bis 4 s
    expect(kurz(band(), zeit(16, { spans: lauf(16, loop), loopFrom: 1920 }))).toEqual([[0, 0, 2, 2], [1, 2, 4, 2], [2, 2, 6, 2]])
    expect(kurz(band(), zeit(13.5, { spans: lauf(13.5, loop), loopFrom: 1920 }))).toEqual([[0, 0, 2, 3.5]])
    expect(kurz(band(), zeit(16, { spans: lauf(16, loop, 2), loopFrom: 1920 }))).toEqual([[0, 2, 2, 2], [1, 2, 4, 2], [2, 2, 6, 2]])
    const p = cutTake(band(), zeit(15.7, { spans: lauf(15.7, loop), loopFrom: 1920, delay: 0.0123 })); p.slice(1).forEach((x, i) => expect(x.from).toBe(p[i].from + p[i].frames))
  })
  it("ein Rest gleich nach dem Sprung ist kein Stück", () => {
    expect(kurz(band(), zeit(13.04, { spans: lauf(13.04, { from: 960, to: 2880 }) }))).toEqual([[0, 0, 2, 3]])
  })
  it("ein Sprung im Lauf beginnt eine neue Runde", () => {
    const spans = logSpans(lauf(12), new Timeline(12, 20, clock, null), 14)
    expect(kurz(band(), zeit(14, { spans }))).toEqual([[0, 0, 2, 2], [1, 20, 4, 2]])
  })
  it("ein neuer Loop im Lauf teilt nicht", () => {
    const line = new Timeline(10, 0, clock, null), vorher = logSpans([], line, 11)
    line.change(12, clock, { from: 0, to: 9600 })
    expect(kurz(band(), zeit(14, { spans: logSpans(vorher, line, 14) }))).toEqual([[0, 0, 2, 4]])
  })
  it("anderes Tempo im Lauf: gleiche Runde, das zweite Stück liegt im neuen Tempo richtig", () => {
    const halb = tempoClock([{ tick: 0, bpm: 60 }]), line = new Timeline(10, 0, clock, null)
    const vorher = logSpans([], line, 11)
    line.change(12, halb, null)
    expect(kurz(band(), zeit(15, { spans: logSpans(vorher, line, 15), clock: halb }))).toEqual([[0, 0, 2, 2], [0, 4, 4, 3]])
  })
  it("endet, wo das Band endet, und beginnt nicht vor ihm", () => {
    expect(kurz(band(4), zeit(15))).toEqual([[0, 0, 2, 2]])
    expect(kurz(band(4, { startFrame: 11 * RATE }), zeit(20))).toEqual([[0, 1, 0, 4]])
    expect(kurz(band(0, { startFrame: null }), zeit(20))).toEqual([])
  })
  it.each([[300, [300]], [301, [150.5, 150.5]], [1000, [250, 250, 250, 250]]])("%i Sekunden werden nahtlose Dateien von höchstens 5 Minuten", (dauer, soll) => {
    const p = cutTake(band(2000), zeit(10 + dauer))
    expect(p.map((x) => x.frames / RATE)).toEqual(soll)
    p.slice(1).forEach((x, i) => {
      expect(x.from).toBe(p[i].from + p[i].frames)
      expect(x.second).toBeCloseTo(p[i].second + p[i].frames / RATE, 9)
      expect(x.round).toBe(0)
    })
  })
  it("sagt je Stück, wie viel fehlte", () => {
    const gaps = [{ from: 0, frames: 100 }, { from: 5 * RATE - 10, frames: 30 }]
    expect(cutTake(band(60, { gaps }), zeit(15, { spans: lauf(15, { from: 960, to: 2880 }) })).map((p) => p.missing)).toEqual([10, 20])
  })
})

describe("takeDelay", () => {
  it("zählt Ausgabe, Eingabe und den eigenen Ausgleich zusammen", () => {
    expect(takeDelay({ base: 0.01, output: 0.03, input: 0.02, adjustMs: -15 })).toBeCloseTo(0.045, 12)
  })
  it("lässt weg, was der Browser nicht weiß", () => {
    expect(takeDelay({ base: 0.01, input: NaN })).toBe(0.01)
    expect(takeDelay({ output: -1, adjustMs: NaN })).toBe(0)
  })
})
