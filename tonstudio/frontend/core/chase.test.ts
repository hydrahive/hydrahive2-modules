import { describe, expect, it } from "vitest"
import type { MidiEvent } from "../types"
import { eventsFrom } from "./chase"
import type { FlatEvent } from "./flatten"

const ev = (time: number, ...event: unknown[]): FlatEvent => ({ time, type: "event", event: [0, ...event] as MidiEvent })
const chased = (events: FlatEvent[], from = 1) =>
  eventsFrom({ trackId: "t", events }, from).map((e) => (e.type === "event" ? [e.time, ...e.event.slice(1)] : [e.time, e.type, e.pitch]))

describe("Einstieg mitten im Song", () => {
  it("holt den letzten Stand der Regler und lässt laufende Noten weg", () => {
    expect(chased([
      ev(0, "cc", 7, 50), { time: 0, type: "on", pitch: 60, velocity: 1 }, ev(0.2, "cc", 7, 90), ev(0.5, "bend", 100),
      { time: 1, type: "on", pitch: 62, velocity: 1 }, { time: 1.5, type: "off", pitch: 60 }, { time: 2, type: "off", pitch: 62 },
    ])).toEqual([[1, "cc", 7, 90], [1, "bend", 100], [1, "on", 62], [2, "off", 62]])
  })
  it("behält die Reihenfolge von Bank, Programm und RPN", () => {
    const rows = [["cc", 0, 8], ["program", 1], ["cc", 101, 0], ["cc", 100, 0], ["cc", 6, 12], ["cc", 101, 127], ["cc", 100, 127], ["cc", 0, 0], ["program", 2]]
    expect(chased(rows.map((r) => ev(0, ...r)))).toEqual(rows.map((r) => [1, ...r]))
  })
  it("beachtet „Regler zurücksetzen“ und lässt „Ton aus“ weg", () => {
    expect(chased([ev(0, "cc", 64, 127), ev(0, "cc", 7, 80), ev(0, "cc", 120, 0), ev(0.5, "cc", 121, 0), ev(0.6, "cc", 1, 9)]))
      .toEqual([[1, "cc", 7, 80], [1, "cc", 121, 0], [1, "cc", 1, 9]])
  })
  it("ändert am Songanfang nichts", () => {
    const events = [ev(0, "cc", 7, 50), ev(0, "cc", 7, 60)]
    expect(eventsFrom({ trackId: "t", events }, 0)).toEqual(events)
  })
})
