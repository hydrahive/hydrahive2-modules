// Leisten unter den Noten ohne Browser: Zeichnen mit der Maus, Reglerstand vor dem Block, Raster und Platz.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Song } from "../../../types"
import { useStudio } from "../../store"
import { barStretches, type SnapMode } from "../../timeline/grid"
import { chooseNotes, chosenNotes, clearNotes } from "../noteSelection"
import { buildRoll, type Roll } from "../roll"
import { clearLane } from "./laneActions"
import { laneBefore, laneChoice, laneFits, laneHeight, laneOf, laneRaster, laneSteps, LANE_HEAD, NOTES_MIN } from "./laneModel"
import { isLaneShown, toggleLane, useLane } from "./laneStore"
import { LaneTool } from "./laneTool"

const BAR = 1920
const muster = (events: unknown[]) => ({
  name: "M", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, events,
  notes: [[0, 480, 60, 40], [480, 480, 62, 40], [960, 480, 64, 40], [1440, 480, 65, 40]],
})
const lied = () => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { v: muster([[0, "cc", 7, 50], [0, "bend", 9000]]), p: muster([]) },
  tracks: [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
    parts: ["v", "p"].map((pattern_id, i) => ({ id: `b${i}`, pattern_id, tick_start: i * BAR, length: BAR, offset: 0, mute: false })) }],
}) as unknown as Song

const s = () => useStudio.getState()
const p = () => s().song!.patterns.p
const spur = () => s().song!.tracks[0] as MidiTrack
const staerken = () => p().notes.map((n) => n[3])
let roll: Roll
let snap: SnapMode
let tool: LaneTool
const zeige = () => { roll = buildRoll(s().song!, spur(), spur().parts[1]) }
/** Leiste 135 px hoch: 127 Stufen auf 127 px, 4 px Luft */
const y = (value: number) => 4 + 127 - value
const ziehen = (...stellen: [tick: number, value: number][]) => {
  const [[x, v], ...rest] = stellen
  tool.down(x / 10, y(v))
  for (const [t, w] of rest) tool.move(t / 10, y(w))
}

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  clearNotes()
  useLane.setState({ id: "velocity", shape: "free", bend: 50, hold: false, open: true, forced: false, fits: true })
  snap = "beat"
  zeige()
  tool = new LaneTool({
    view: { scale: 0.1, scroll: 0, width: 192 }, get roll() { return roll }, getSnap: () => snap, panBy: () => false, invalidate: () => undefined,
  }, () => s().song!.patterns)
  tool.resize(135)
})

describe("Anschlag", () => {
  it("freie Hand, Linie und Kurve: der Song ändert sich erst beim Loslassen, je ein Schritt", () => {
    ziehen([0, 100], [480, 60], [960, 20])
    expect([staerken(), s().past.length]).toEqual([[40, 40, 40, 40], 0])
    tool.up()
    expect(staerken()).toEqual([100, 60, 20, 40])
    zeige(); useLane.setState({ shape: "line" })
    ziehen([0, 10], [700, 90], [1440, 100]); tool.up()
    const linie = staerken()
    expect([linie[0], Math.abs(linie[1] - 40) <= 1, Math.abs(linie[2] - 70) <= 1, linie[3]]).toEqual([10, true, true, 100])
    zeige(); useLane.setState({ shape: "curve", bend: 100 })
    ziehen([0, 10], [1440, 100]); tool.up()
    const kurve = staerken()
    expect([kurve[0], kurve[1] < linie[1] - 10, kurve[2] < linie[2] - 10, kurve[3]]).toEqual([10, true, true, 100])
    expect(s().past.map((x) => x.label)).toEqual(["lane_velocity", "lane_velocity", "lane_velocity"])
    s().undo()
    expect(staerken()).toEqual(linie)
  })
  it("mit Auswahl ändern sich nur gewählte Noten, sie bleiben ausgewählt; Abbruch ändert nichts", () => {
    chooseNotes("p", [p().notes[1], p().notes[2]])
    ziehen([0, 100], [1440, 100]); tool.up()
    expect([staerken(), [...chosenNotes()].map((n) => n[2])]).toEqual([[40, 100, 100, 40], [62, 64]])
    zeige()
    ziehen([0, 5], [1440, 5]); tool.cancel(); tool.up()
    expect([staerken(), s().past.length]).toEqual([[40, 100, 100, 40], 1])
  })
})

describe("Regler", () => {
  it("nach dem Bereich steht wieder, was der Block davor eingestellt hat, nicht der Standardwert", () => {
    expect([laneBefore(s().song!.patterns, spur(), spur().parts[1], laneOf("cc7")!), laneBefore(s().song!.patterns, spur(), spur().parts[0], laneOf("cc7")!)]).toEqual([50, 100])
    useLane.setState({ id: "cc7" })
    ziehen([500, 90]); tool.up()
    expect(p().events).toEqual([[480, "cc", 7, 90], [960, "cc", 7, 50]])
  })
  it("Linie bis ans Ende, mit „Halten“ bleibt der letzte Wert; löschen und leeren", () => {
    useLane.setState({ id: "cc11", shape: "line", hold: true })
    ziehen([0, 100], [1900, 10]); tool.up()
    expect(p().events).toEqual([[0, "cc", 11, 100], [480, "cc", 11, 70], [960, "cc", 11, 40], [1440, "cc", 11, 10]])
    zeige(); useLane.setState({ shape: "erase" })
    ziehen([500, 0], [1000, 0]); tool.up()
    expect(p().events.map((e) => e[0])).toEqual([0, 1440])
    clearLane("p", "cc11")
    expect([p().events, s().past.map((x) => x.label)]).toEqual([[], ["lane_draw", "lane_erase", "lane_erase"]])
  })
  it("Pedal: oben gedrückt, unten los; Tonhöhenrad rastet in der Mitte ein", () => {
    useLane.setState({ id: "cc64" })
    ziehen([0, 120], [1000, 5]); tool.up()
    expect(p().events).toEqual([[0, "cc", 64, 127], [1440, "cc", 64, 0]])
    zeige()
    ziehen([500, 5], [600, 5]); tool.up()
    expect(p().events).toEqual([[0, "cc", 64, 127], [480, "cc", 64, 0], [960, "cc", 64, 127], [1440, "cc", 64, 0]])
    useLane.setState({ id: "bend" })
    expect([tool.valueAt(4 + 63.5 + 2), tool.valueAt(4), tool.valueAt(131)]).toEqual([8192, 16383, 0])
  })
  it("Auswahl und Verlauf: weitere Regler des Blocks, je Tick der letzte Wert, CC 121 stellt zurück", () => {
    const pattern = { ...p(), events: [[0, "cc", 74, 5], [0, "cc", 0, 1], [10, "cc", 1, 9], [10, "cc", 1, 20], [30, "cc", 121, 0], [0, "program", 4]] } as typeof roll.pattern
    expect(laneChoice(pattern, "velocity")).toEqual(["velocity", "cc7", "cc11", "cc64", "cc1", "bend", "cc74"])
    expect(laneSteps(pattern, "cc1")).toEqual([{ tick: 10, value: 20 }, { tick: 30, value: 0 }])
    expect([laneOf("cc0"), laneOf("velocity"), laneOf("quatsch")]).toEqual([null, null, null])
  })
})

describe("Raster und Platz", () => {
  it("auto teilt grobe Felder, Alt zentriert das Feld am Zeiger", () => {
    const bars = barStretches([{ tick: 0, num: 4, den: 4 }])
    expect(laneRaster(bars, 100, 0.1, "beat")).toEqual({ step: 480, origin: 0 })
    expect(laneRaster(bars, 100, 0.0125, "auto")).toEqual({ step: 480, origin: 0 })
    const { step, origin } = laneRaster(bars, 480, 0.1, "off")
    expect([step, (480 + origin) % step]).toEqual([60, 30])
  })
  it("den Noten bleiben 100 px, sonst beginnt die Leiste eingeklappt; von Hand geht sie trotzdem auf", () => {
    expect([165, 166].map(laneFits)).toEqual([false, true])
    for (const space of [166, 168, 200, 300, 418, 900]) expect(space - LANE_HEAD - laneHeight(space)).toBeGreaterThanOrEqual(NOTES_MIN)
    const zustand = { ...useLane.getState(), fits: false }
    expect([isLaneShown(zustand), isLaneShown({ ...zustand, forced: true })]).toEqual([false, true])
    // Bei genug Platz geöffnet: Wird das Fenster kleiner, klappt sie wieder ein.
    toggleLane(); toggleLane()
    useLane.setState({ fits: false })
    expect(isLaneShown(useLane.getState())).toBe(false)
    toggleLane()
    expect(isLaneShown(useLane.getState())).toBe(true)
  })
})
