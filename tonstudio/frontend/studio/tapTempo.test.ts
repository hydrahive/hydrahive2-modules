import { beforeEach, expect, it, vi } from "vitest"

const ort = vi.hoisted(() => ({ tick: 0 }))
vi.mock("./player", () => ({ position: () => ort.tick }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { Song } from "../types"
import { useStudio } from "./store"
import { tap } from "./tapTempo"

const lied = (id: string) => ({
  id, bpm: 120, tempo_map: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 90 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  chords: [], sections: [], patterns: {}, tracks: [],
}) as unknown as Song
const tempi = () => useStudio.getState().song!.tempo_map.map((p) => p.bpm)

beforeEach(() => {
  vi.useFakeTimers()
  ort.tick = 0
  useStudio.setState({ song: lied("s"), status: "saved" })
})

it("ändert das Tempo an der Songstelle und meldet die Änderung zum Speichern", () => {
  ort.tick = 2000
  for (const t of [10_000, 10_400]) tap(t)
  expect([tempi(), useStudio.getState().status]).toEqual([[120, 90], "saved"])
  tap(10_800)
  expect([tempi(), useStudio.getState().status, useStudio.getState().lastChange]).toEqual([[120, 150], "dirty", "tempo"])
})
it("beginnt beim Übergang in den nächsten Tempo-Abschnitt neu", () => {
  for (const t of [20_000, 20_400]) tap(t)
  ort.tick = 1920
  for (const t of [20_800, 21_200]) tap(t)
  expect(tempi()).toEqual([120, 90])
  tap(21_600)
  expect(tempi()).toEqual([120, 150])
})
it("nimmt keine Schläge in einen anderen Song mit und braucht einen offenen Song", () => {
  for (const t of [30_000, 30_400]) tap(t)
  useStudio.setState({ song: lied("anderer") })
  tap(30_800)
  expect(tempi()).toEqual([120, 90])
  useStudio.setState({ song: null })
  expect(() => tap(31_200)).not.toThrow()
})
it("macht aus einer Reihe einen Schritt, auch bei langsamen Schlägen, und aus der nächsten Reihe einen neuen", () => {
  useStudio.setState({ past: [], future: [] })
  const steps = () => useStudio.getState().past.length
  /** Ungleichmäßig wie von Hand: Jeder Schlag ab dem dritten ändert das Tempo. */
  const series = (start: number, gaps: number[]) => {
    const seen: number[] = []
    let now = start
    for (const gap of [0, ...gaps]) {
      now += gap
      vi.setSystemTime(now)
      tap(now)
      seen.push(tempi()[0])
    }
    return new Set(seen.slice(2)).size
  }
  expect(series(100_000, [1500, 1400, 1200, 1700])).toBeGreaterThan(1)
  const slow = tempi()[0]
  expect(steps()).toBe(1)
  expect(series(110_000, [500, 450, 400, 550])).toBeGreaterThan(1)
  expect(steps()).toBe(2)
  useStudio.getState().undo()
  expect(tempi()[0]).toBe(slow)
  useStudio.getState().undo()
  expect(tempi()[0]).toBe(120)
})
