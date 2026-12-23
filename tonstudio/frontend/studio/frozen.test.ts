import { expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Song } from "../types"
import { freezeState } from "./frozen"

it("„wird gerechnet“ gilt nur im Song, für den gerechnet wird: Spuren heißen überall t1, t2 …", () => {
  const spur = { id: "t1", kind: "midi", frozen: true, parts: [], instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false } } as unknown as MidiTrack
  const lied = (id: string) => ({ id, patterns: {}, tempo_map: [{ tick: 0, bpm: 120 }], tracks: [spur] }) as unknown as Song
  const stand = { sounds: [], problems: {}, working: { songId: "s1", id: "t1", share: 0.5 } }
  expect(["s1", "s2"].map((id) => freezeState(stand, lied(id), spur))).toEqual(["working", "waiting"])
})
