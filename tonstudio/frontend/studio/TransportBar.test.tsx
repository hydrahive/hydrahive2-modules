// Anzeige der Transportleiste, wenn der Song keinen einzigen Block hat
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
// Beim Rendern ohne Browser liefert zustand sonst immer den Anfangszustand.
vi.mock("./player", async (original) => {
  const real = await original<typeof import("./player")>()
  return { ...real, usePlayer: Object.assign((pick?: (s: unknown) => unknown) => (pick ? pick(real.usePlayer.getState()) : real.usePlayer.getState()), real.usePlayer) }
})

import type { Song } from "../types"
import { usePlayer } from "./player"
import { TransportBar } from "./TransportBar"

const empty = { id: "s", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {}, tracks: [] } as unknown as Song
const button = () => /<button[^>]*data-state="[^"]*"[^>]*>/.exec(renderToStaticMarkup(<TransportBar song={empty} />))![0]
const locked = () => /\sdisabled=/.test(button())

beforeEach(() => usePlayer.setState({ state: "stopped", loading: false }))

it("ohne Blöcke startet nichts, aber was läuft oder lädt, lässt sich stoppen", () => {
  expect(locked()).toBe(true)
  usePlayer.setState({ state: "playing" })
  expect(locked()).toBe(false)
  usePlayer.setState({ state: "stopped", loading: true })
  expect(locked()).toBe(false)
})
