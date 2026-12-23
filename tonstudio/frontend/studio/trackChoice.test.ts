// Gewählte Spur: folgt den ausgewählten Blöcken, überlebt Löschen und Songwechsel, steht nie im Verlauf.
import { beforeEach, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { moveParts } from "../edit/parts"
import type { Song } from "../types"
import { select } from "./selection"
import { useStudio } from "./store"
import { newTrack, runTrack } from "./trackActions"
import { chosenTrack, chooseTrack, useTrackChoice } from "./trackChoice"

const muster = { name: "M", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [[0, 240, 60, 90]], events: [] }
const spur = (id: string) => ({
  id, kind: "midi", name: id, color: null, inserts: [], sends: {}, automation: [], instrument: { soundfont: "builtin", drums: false },
  parts: [{ id: `b-${id}`, pattern_id: "p", tick_start: 0, length: 1920, offset: 0, mute: false }],
})
const lied = (id: string, ...ids: string[]) => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster }, tracks: ids.map(spur), lyrics: { ref: null }, score: { ref: null },
}) as unknown as Song
const s = () => useStudio.getState()
const gewaehlt = () => chosenTrack(s().song!, useTrackChoice.getState().id)?.id

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied("s1", "a", "b", "c"))
})

it("ohne Wahl die erste, Blöcke einer Spur wählen sie, Blöcke mehrerer Spuren ändern nichts", () => {
  expect(gewaehlt()).toBe("a")
  select(["b-b"])
  expect(gewaehlt()).toBe("b")
  select(["b-a", "b-c"])
  expect(gewaehlt()).toBe("b")
  select([])
  expect(gewaehlt()).toBe("b")
  expect(s().past).toEqual([])
})
it("folgt einem Block, der auf eine andere Spur wandert, sonst bleibt die eigene Wahl", () => {
  select(["b-a"])
  chooseTrack("b")
  s().change("title", (x) => ({ ...x, title: "Neu" }))
  s().change("block_mute", (x) => ({ ...x, tracks: x.tracks.map((t) => ({ ...t })) }))
  expect(gewaehlt()).toBe("b")
  s().change("move", (x) => moveParts(x, ["b-a"], { ticks: 0, tracks: 2 }))
  expect(gewaehlt()).toBe("c")
})
it("neue Spur ist gewählt, nach dem Löschen die Nachbarin, im nächsten Song wieder die erste", async () => {
  const neu = newTrack("midi", "Neu")
  expect(gewaehlt()).toBe(neu)
  runTrack("delete", neu!)
  expect(gewaehlt()).toBe("c")
  chooseTrack("b")
  runTrack("delete", "b")
  expect(gewaehlt()).toBe("c")
  useStudio.setState({ status: "saved" })
  await s().adopt("p1", lied("s2", "a", "b", "c"))
  expect(gewaehlt()).toBe("a")
})
