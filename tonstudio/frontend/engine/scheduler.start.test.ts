// Einstieg mitten im Song: Erst die Grundstellung der Spur, dann der nachgeholte Reglerstand. Die Bibliothek sortiert
// nach der Uhrzeit, schon ein Rundungsfehler von 1e-16 s dreht beides um (falsches Instrument, kein Tonhöhenrad).
import { afterEach, expect, it, vi } from "vitest"
import type { TrackEvents } from "../core/flatten"
import { Scheduler } from "./scheduler"
import type { StudioEngine } from "./types"

afterEach(() => { vi.useRealTimers() })

it("nichts wird vor der Grundstellung geplant, egal wie die Startzeit rundet", () => {
  vi.useFakeTimers()
  const track: TrackEvents = { trackId: "a", events: [
    { time: 1, type: "event", event: [0, "program", 56] }, { time: 5, type: "on", pitch: 60, velocity: 100 }] }
  let gerundet = 0
  for (let block = 0; block < 400; block++) {
    const reset: number[] = [], zeiten: number[] = []
    const engine = {
      resetTrack: (_: string, time: number) => reset.push(time),
      event: (_id: string, _ev: unknown, time: number) => zeiten.push(time),
      noteOn: () => undefined, noteOff: () => undefined, panic: () => undefined,
    } as unknown as StudioEngine
    const scheduler = new Scheduler({ currentTime: block * 128 / 44100 } as BaseAudioContext, engine)
    const start = scheduler.play([track], 4.7)
    if (start - 4.7 + 4.7 < start) gerundet++
    expect(zeiten).toHaveLength(1)
    expect(zeiten[0]).toBeGreaterThanOrEqual(reset[0])
    scheduler.stop()
  }
  expect(gerundet, "der Fall kommt in der Messreihe vor").toBeGreaterThan(0)
})
