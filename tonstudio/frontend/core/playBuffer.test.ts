import { describe, expect, it } from "vitest"
import { Timeline } from "../engine/timeline"
import type { PlayEvent } from "../studio/record/playEvents"
import { BUFFER_EVENTS, rememberPlayed, retrospective } from "./playBuffer"
import { logSpans } from "./spanLog"
import { takeOf } from "./takes"
import { tempoClock } from "./time"

const clock = tempoClock([{ tick: 0, bpm: 120 }])
const ton = (pitch: number, an: number, aus: number): PlayEvent[] => [{ type: "on", pitch, velocity: 90, time: an }, { type: "off", pitch, time: aus }]
const merke = (played: PlayEvent[]) => played.reduce<readonly PlayEvent[]>(rememberPlayed, [])
const noten = (t: ReturnType<typeof retrospective>) => t.rounds.map((r) => r.notes.map((n) => [n.start, n.end, n.pitch]))

describe("Ringpuffer", () => {
  it("60 Sekunden und 2.000 Ereignisse", () => {
    expect(merke([...ton(60, 1, 2), ...ton(62, 61.5, 62.5)]).map((e) => e.time)).toEqual([61.5, 62.5])
    const viele = merke(Array.from({ length: BUFFER_EVENTS + 50 }, (_, i): PlayEvent => ({ type: "bend", value: i, time: i / 100 })))
    expect([viele.length, viele[0]]).toEqual([BUFFER_EVENTS, { type: "bend", value: 50, time: 0.5 }])
  })
})
describe("Nachträglich übernehmen", () => {
  it("im Lauf dasselbe wie eine Aufnahme, auch über Loop-Sprünge", () => {
    const spans = logSpans([], new Timeline(10, 0, clock, { from: 0, to: 1920 }), 15)
    const played = [...ton(60, 10.5, 11), ...ton(62, 12.5, 13)]
    const t = retrospective(merke(played), { spans, end: 15, tick: 0, clock })
    expect(t).toEqual(takeOf(played, { spans, end: 15 }))
    expect(noten(t)).toEqual([[[480, 960, 60]], [[480, 960, 62]], []])
  })
  it("im Stillstand: der erste Ton an der Songstelle, die Abstände wie gespielt", () => {
    expect(noten(retrospective(merke([...ton(60, 5, 5.5), ...ton(62, 6, 6.5)]), { spans: [], end: 9, tick: 1920, clock }))).toEqual([[[1920, 2400, 60], [2880, 3360, 62]]])
  })
  it("erst im Lauf, dann frei gespielt: nur das freie Spiel; umgekehrt nur der Lauf", () => {
    const line = new Timeline(10, 0, clock, null)
    const spans = logSpans(logSpans([], line, 11), null, 12)
    const zeit = { spans, end: 20, tick: 0, clock }
    expect(noten(retrospective(merke([...ton(60, 11, 11.5), ...ton(62, 15, 15.5)]), zeit))).toEqual([[[0, 480, 62]]])
    expect(noten(retrospective(merke([...ton(62, 5, 5.5), ...ton(60, 11, 11.5)]), zeit))).toEqual([[[960, 1440, 60]]])
  })
  it("nichts gespielt oder nur Regler: leer", () => {
    expect(retrospective([], { spans: [], end: 1, tick: 0, clock })).toEqual({ rounds: [] })
    expect(retrospective([{ type: "cc", controller: 1, value: 5, time: 0 }], { spans: [], end: 1, tick: 0, clock })).toEqual({ rounds: [] })
  })
})
