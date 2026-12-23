// Stand-Blöcke des Songablaufs (edit/seamState.ts) sind Technik: Im Studio sieht und trifft man sie nicht.
import { beforeEach, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { LIMITS } from "../edit/limits"
import { EditError } from "../edit/errors"
import { isStateId } from "../edit/seamState"
import { deleteSection } from "../edit/sections"
import type { MidiTrack, Part, Song } from "../types"
import { runAction } from "./blockActions"
import { select, selectAll, selected } from "./selection"
import { useStudio } from "./store"
import { buildScene } from "./timeline/scene"

const BAR = 1920
const block = (id: string, pattern_id: string, tick_start: number): Part => ({ id, pattern_id, tick_start, length: BAR, offset: 0, mute: false })
const pattern = (events: unknown[]) => ({ name: "M", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, notes: [[0, 240, 60, 90]], events })
const track = (id: string, ...parts: Part[]) => ({
  id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, parts,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
})
/** Die Lautstärke steht nur in Abschnitt 1. */
const song = () => ({
  id: "s1", title: "T", version: 1, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], lyrics: { ref: null }, score: { ref: null },
  sections: [{ id: "x", name: "A", kind: "intro", tick_start: 0, tick_end: BAR, lyrics_section: null }],
  patterns: { p: pattern([[0, "cc", 7, 55]]), q: pattern([]) }, tracks: [track("a", block("b1", "p", 0), block("b2", "q", BAR))],
}) as unknown as Song
const parts = () => (useStudio.getState().song!.tracks[0] as MidiTrack).parts
const states = () => parts().filter((p) => isStateId(p.id))

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await useStudio.getState().adopt("p1", deleteSection(song(), "x"))
  select([])
})

it("Zeitachse, „Alles auswählen“ und Löschen lassen den Stand-Block in Ruhe", () => {
  expect(states()).toHaveLength(1)
  expect(buildScene(useStudio.getState().song!).lanes[0].blocks.map((b) => b.id)).toEqual(["b2"])
  selectAll()
  expect([...selected()]).toEqual(["b2"])
  select([states()[0].id])
  expect(selected().size).toBe(0)
  selectAll()
  runAction("delete", 0)
  expect(parts().map((p) => p.id)).toEqual([states()[0]?.id])
})

it("ein verlängerter Stand-Block ist ein gewöhnlicher Block und wieder zu sehen", () => {
  const { id } = states()[0]
  useStudio.getState().change("resize", (s) => ({
    ...s, tracks: s.tracks.map((t) => ({ ...t, parts: (t as MidiTrack).parts.map((p) => (p.id === id ? { ...p, length: BAR } : p)) }) as MidiTrack),
  }))
  expect(buildScene(useStudio.getState().song!).lanes[0].blocks.map((b) => b.id)).toContain(id)
  selectAll()
  expect(selected().has(id)).toBe(true)
})

it("Stand-Blöcke zählen zur Grenze: Meldung statt zu großem Song", () => {
  const s = song()
  const full = { ...s, tracks: [track("a", block("b1", "p", 0), ...Array.from({ length: LIMITS.parts }, (_, i) => block(`b${i + 2}`, "q", BAR * (i + 1))))] } as unknown as Song
  // Abschnitt 1 enthält einen Block, der wegfällt. Der Stand-Block nimmt seinen Platz ein, einer ist zu viel.
  expect(() => deleteSection(full, "x")).toThrow(EditError)
})
