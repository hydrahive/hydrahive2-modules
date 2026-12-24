import { expect, it } from "vitest"
import type { AudioTrack, Song } from "../types"
import { addMicClips, roundsOnTrack } from "./micTake"

const lied = { tracks: [{ id: "g", kind: "audio", clips: [{ id: "c1", source_rel: "a", t_start: 1 }] }, { id: "m", kind: "midi", parts: [{ id: "c2" }] }], patterns: {}, sections: [], chords: [], tempo_map: [], signature_map: [], master: {} } as unknown as Song
const teil = (round: number, second: number, duration: number) => ({ round, second, duration })

it("Durchläufe: Überspieltes bleibt draußen, was woanders im Song liegt, kommt mit", () => {
  expect([...roundsOnTrack([teil(0, 0, 4), teil(1, 0, 4), teil(2, 0, 1)])]).toEqual([2])
  expect([...roundsOnTrack([teil(0, 0, 4), teil(1, 20, 3)])].sort()).toEqual([0, 1])
  expect([...roundsOnTrack([teil(0, 0, 300), teil(0, 300, 100), teil(1, 100, 5)])]).toEqual([1])
  expect(roundsOnTrack([]).size).toBe(0)
})
it("Clips liegen über den alten, vor dem Songanfang fehlt das Stück davor", () => {
  const next = addMicClips(lied, "g", [{ source_rel: "neu", second: 2, duration: 3 }, { source_rel: "frueh", second: -0.5, duration: 2 }, { source_rel: "weg", second: -3, duration: 2 }]), { clips } = next.tracks[0] as AudioTrack
  expect(clips.map((c) => [c.source_rel, c.t_start, c.src_start, c.src_end])).toEqual([["a", 1, undefined, undefined], ["neu", 2, 0, 3], ["frueh", 0, 0.5, 2]])
  expect(new Set(["c2", ...clips.map((c) => c.id)]).size).toBe(4); expect(clips[1]).toMatchObject({ gain_db: 0, fade_in: 0, fade_out: 0 })
  for (const id of ["m", "fehlt"]) expect(addMicClips(lied, id, [{ source_rel: "neu", second: 2, duration: 3 }])).toBe(lied)
})

it("kurz nach dem Loop-Sprung gestoppt: Der vorige ganze Durchlauf kommt auf die Spur, nicht der Rest", () => {
  expect([...roundsOnTrack([teil(0, 4, 8), teil(1, 4, 8), teil(2, 4, 0.6)], 4)]).toEqual([1])
  expect([...roundsOnTrack([teil(0, 0, 12), teil(1, 4, 0.6)], 4)], "der erste begann vor dem Loop").toEqual([0])
  expect([...roundsOnTrack([teil(0, 4, 8), teil(1, 4, 5)], 4)]).toEqual([1])
  // Mit Anlauf (0 bis 4 s): Er bleibt immer, dazu der letzte ganze Durchlauf.
  expect([...roundsOnTrack([teil(0, 0, 4), teil(1, 4, 8), teil(2, 4, 8)], 4)].sort()).toEqual([0, 2])
  expect([...roundsOnTrack([teil(0, 0, 4), teil(1, 4, 8), teil(2, 4, 7.9)], 4)].sort()).toEqual([0, 2]); expect([...roundsOnTrack([teil(0, 0, 4), teil(1, 4, 8), teil(2, 4, 1)], 4)].sort()).toEqual([0, 1])
  // Selbst gesprungen: Auch ein kurzes Stück ist gewollt.
  expect([...roundsOnTrack([teil(0, 4, 8), teil(1, 6, 1)], 4)]).toEqual([1]); expect([...roundsOnTrack([teil(0, 4, 8), teil(1, 30, 1)], 4)].sort()).toEqual([0, 1])
})
