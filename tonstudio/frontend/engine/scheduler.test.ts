import { describe, expect, it } from "vitest"
import type { FlatEvent } from "../core/flatten"
import { tempoClock } from "../core/time"
import type { LaneInput } from "./lane"
import { Scheduler } from "./scheduler"
import type { Loop } from "./timeline"
import type { StudioEngine } from "./types"

const clock = tempoClock([{ tick: 0, bpm: 120 }]) // 960 Ticks je Sekunde
const note = (time: number, pitch: number, length = 0.2): FlatEvent[] =>
  [{ time, type: "on", pitch, velocity: 100 }, { time: time + length, type: "off", pitch }]
const cc = (time: number, value: number): FlatEvent => ({ time, type: "event", event: [0, "cc", 7, value] })
const lane = (events: FlatEvent[], delay = 0): LaneInput =>
  ({ trackId: "t", events: [...events].sort((a, b) => a.time - b.time), delay })

/** Uhr zum Vorstellen und ein Motor, der nur mitschreibt */
function setup() {
  const ctx = { currentTime: 0 }
  const log: [string, number, number][] = []
  let tick: () => void = () => undefined
  const put = (name: string, value: number, time = 0) => log.push([name, value, Math.round((time - 0.1) * 1000) / 1000])
  const engine = {
    noteOn: (_: string, pitch: number, _v: number, time?: number) => put("on", pitch, time),
    noteOff: (_: string, pitch: number, time?: number) => put("off", pitch, time),
    event: (_: string, ev: number[], time?: number) => put("cc", ev[3], time),
    resetTrack: (_: string, time?: number) => put("reset", 0, time),
    panic: () => put("panic", 0, 0.1),
  } as unknown as StudioEngine
  let ended = 0
  const scheduler = new Scheduler(ctx as BaseAudioContext, engine, { ended: () => ended++ },
    { start: (t) => { tick = t }, stop: () => { tick = () => undefined }, dispose: () => undefined })
  return {
    log, scheduler, ended: () => ended,
    /** Songzeit seit dem Start, der erste Ton kommt nach 0,1 s Vorlauf */
    runTo(time: number) {
      while (ctx.currentTime < time + 0.1 - 1e-9) {
        ctx.currentTime += 0.025
        tick()
      }
    },
  }
}
const song = (tracks: LaneInput[], loop: Loop | null = null, end?: number) => ({ tracks, clock, loop, end })

describe("Ablaufplaner", () => {
  it("beendet Noten am Loop-Ende und stellt die Regler zurück", () => {
    const s = setup()
    s.scheduler.play(song([lane([cc(0, 90), ...note(0, 60), ...note(0.5, 62, 2), cc(0.7, 20)])], { from: 0, to: 960 }))
    s.runTo(1.2)
    expect(s.log).toEqual([
      ["reset", 0, 0], ["cc", 90, 0], ["on", 60, 0], ["off", 60, 0.2], ["on", 62, 0.5], ["cc", 20, 0.7],
      ["off", 62, 1], ["reset", 0, 1], ["cc", 90, 1], ["on", 60, 1], ["off", 60, 1.2],
    ])
  })
  it("spielt versetzte Spuren vor und hinter dem Loop-Punkt", () => {
    const early = setup()
    early.scheduler.play(song([lane([...note(0, 60, 0.1), ...note(0.5, 62, 0.1)], -0.1)], { from: 0, to: 960 }))
    early.runTo(1)
    expect(early.log.filter((e) => e[0] === "on")).toEqual([["on", 62, 0.4], ["on", 60, 0.9]])
    const late = setup()
    late.scheduler.play(song([lane([...note(0, 60, 0.1), ...note(0.9, 62, 0.1)], 0.2)], { from: 0, to: 960 }))
    late.runTo(1.2)
    expect(late.log.filter((e) => e[0] === "on")).toEqual([["on", 60, 0.2], ["on", 62, 1.1], ["on", 60, 1.2]])
  })
  it("trifft beim Einstieg die Note an der Startstelle auch mit Versatz", () => {
    const s = setup()
    s.scheduler.play(song([lane([...note(0.5, 60), ...note(0.7, 62)], -0.2)]), 0.5)
    s.runTo(0.3)
    expect(s.log.filter((e) => e[0] === "on")).toEqual([["on", 62, 0]])
  })
  it("tauscht Noten im Lauf: Weggefallene enden, verlängerte klingen weiter", () => {
    const s = setup()
    const later = note(1, 72)
    s.scheduler.play(song([lane([...note(0, 60, 2), ...note(0, 64, 2), ...later])]))
    s.runTo(0.4)
    s.log.length = 0
    s.scheduler.update(song([lane([{ time: 0, type: "on", pitch: 60, velocity: 1 }, { time: 0.8, type: "off", pitch: 60 }, ...later])]), false)
    s.runTo(1.2)
    expect(s.log).toEqual([["off", 64, 0.55], ["off", 60, 0.8], ["on", 72, 1], ["off", 72, 1.2]])
  })
  it("beendet die Noten einer gelöschten Spur", () => {
    const s = setup()
    s.scheduler.play(song([lane(note(0, 60, 2))]))
    s.runTo(0.4)
    s.log.length = 0
    s.scheduler.update(song([]), false)
    expect(s.log).toEqual([["off", 60, 0.55], ["cc", 0, 0.55], ["cc", 0, 0.55]])
  })
  it("wechselt das Tempo ohne Sprung", () => {
    const s = setup()
    s.scheduler.play(song([lane(note(1, 60))]))
    s.runTo(0.35) // geplant bis 0,5 s, also bis Tick 480
    const slow = tempoClock([{ tick: 0, bpm: 60 }])
    s.scheduler.update({ tracks: [lane(note(2, 60))], clock: slow, loop: null }, true)
    s.runTo(1.6)
    expect(s.log.filter((e) => e[0] === "on")).toEqual([["on", 60, 1.5]])
  })
  it("meldet das Songende einmal, auch nach einem gelösten Loop", () => {
    const s = setup()
    const track = lane(note(0, 60, 0.5))
    s.scheduler.play(song([track], { from: 0, to: 480 }, 1))
    s.runTo(2.1)
    expect([s.ended(), s.scheduler.timeline === null]).toEqual([0, false])
    s.scheduler.update(song([track], null, 1), true)
    s.runTo(4)
    expect([s.ended(), s.scheduler.timeline]).toEqual([1, null])
    expect(s.log.filter((e) => e[0] === "on").length).toBe(s.log.filter((e) => e[0] === "off").length)
  })
  it("sendet nach einer neuen Klangbank die Regler der laufenden Stelle", () => {
    const s = setup()
    s.scheduler.play(song([lane([cc(0, 90), cc(0.5, 30), cc(2, 1)])]))
    s.runTo(0.6)
    s.log.length = 0
    s.scheduler.resync()
    expect(s.log).toEqual([["cc", 30, 0.62]])
  })
})

it("Geänderter Parameter im Lauf: Der neue Wert wird gesendet, unveränderte lassen alles in Ruhe", () => {
  const rpn = (...values: number[]): FlatEvent[] => values.flatMap((v, nr) => [[101, 0], [100, nr], [6, v]].map(([c, x]): FlatEvent => ({ time: 0, type: "event", event: [0, "cc", c, x] })))
  const s = setup()
  s.scheduler.play(song([lane([...rpn(5, 5, 7), ...note(0, 60, 4)])]))
  s.runTo(0.5); s.log.length = 0
  s.scheduler.update(song([lane([...rpn(5, 5, 7), ...note(0, 60, 4)])]), false); expect(s.log).toEqual([])
  s.scheduler.update(song([lane([...rpn(7, 5, 7), ...note(0, 60, 4)])]), false)
  expect(s.log.map((e) => [e[0], e[1]])).toEqual([["reset", 0], ...[0, 0, 7, 0, 1, 5, 0, 2, 7].map((v) => ["cc", v])])
})
