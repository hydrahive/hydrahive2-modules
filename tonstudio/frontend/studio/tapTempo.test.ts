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
