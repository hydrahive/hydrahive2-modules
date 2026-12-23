// Einstieg mitten im Song: Erst die Grundstellung der Spur, dann alles andere. Die Bibliothek sortiert nach der Uhrzeit,
// schon ein Rundungsfehler von 1e-16 s dreht beides um (falsches Instrument, kein Tonhöhenrad).
import { afterEach, expect, it, vi } from "vitest"
import type { TrackEvents } from "../core/flatten"
import { Scheduler } from "./scheduler"
import type { StudioEngine } from "./types"

afterEach(() => { vi.useRealTimers() })

it("nichts wird vor der Grundstellung geplant, auch kein Ereignis, das durch Rundung knapp vor dem Einstieg liegt", () => {
  vi.useFakeTimers()
  const track: TrackEvents = { trackId: "a", events: [
    { time: 1, type: "event", event: [0, "program", 56] },
    // Gehört zur Startstelle 4,7 s, liegt durch Rundung aber einen Hauch davor
    { time: 4.7 - 5e-7, type: "event", event: [0, "bend", 9000] }, { time: 4.7 - 5e-7, type: "on", pitch: 60, velocity: 100 }] }
  const log: [string, number][] = []
  const engine = {
    resetTrack: (_: string, time: number) => log.push(["reset", time]),
    event: (_id: string, ev: unknown[], time: number) => log.push([ev[1] as string, time]),
    noteOn: (_id: string, _p: number, _v: number, time: number) => log.push(["on", time]),
    noteOff: () => undefined, panic: () => undefined,
  } as unknown as StudioEngine
  const start = new Scheduler({ currentTime: 0 } as BaseAudioContext, engine).play([track], 4.7)
  expect(log.map(([was]) => was)).toEqual(["reset", "program", "bend", "on"])
  for (const [was, time] of log) expect(time, was).toBeGreaterThanOrEqual(start)
})
