import { expect, it } from "vitest"
import type { StemPlan } from "../../engine/stemPlan"
import type { Song } from "../../types"
import { packageInfo, packageLyrics, packageSections } from "./packageInfo"

const abschnitt = (name: string, tick_start: number, tick_end: number) => ({ id: name, name, kind: "verse", tick_start, tick_end, lyrics_section: null })
const lied = (more: object = {}) => ({
  id: "s", version: 7, tempo_map: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }], key: "A-Moll", score: { ref: null },
  sections: [abschnitt("B", 1920, 3840), abschnitt("A", 0, 1920)], ...more,
}) as unknown as Song

it("Abschnitte stehen in Sekunden ab Anfang der Datei, sortiert, beschnitten und ohne leere", () => {
  expect(packageSections(lied(), { from: 0 }, 5)).toEqual([{ name: "A", kind: "verse", t_start: 0, t_end: 2 }, { name: "B", kind: "verse", t_start: 2, t_end: 5 }])
  expect(packageSections(lied(), { from: 2 }, 1).map((s) => [s.name, s.t_start, s.t_end])).toEqual([["B", 0, 1]])
})

it("Eckdaten gelten am Anfang des Bereichs, Stille hat keine Lautheit", () => {
  const spur: StemPlan = { kind: "track", id: "t1", name: "Bass", trackIds: ["t1"] }
  const info = packageInfo(lied(), { from: 2, to: 6, keep: 6 }, 4, -14.123, [spur], { version: 0, text: "" })
  expect(info).toMatchObject({ song_id: "s", song_version: 7, bpm: 60, key: "A-Moll", loudness: -14.1, lyrics: null })
  expect(info.files).toEqual([{ kind: "mix", name: "", track_ids: [] }, { kind: "track", name: "Bass", track_ids: ["t1"] }])
  expect(packageInfo(lied(), { from: 0, to: 6, keep: 6 }, 6, -Infinity, [], { version: 0, text: "" }).loudness).toBeNull()
})

it("Liedtext kommt aus der MIDI-Datei, mit Zeilen und Absätzen", () => {
  const texts = [[0, "name", "Titel"], [0, "lyric", "\\Hal"], [10, "lyric", "lo "], [20, "lyric", "du"], [30, "lyric", "/Zeile"], [40, "lyric", "\\Neu\r"]]
  expect(packageLyrics(lied({ score: { ref: null, texts } }))).toBe("Hallo du\nZeile\n\nNeu")
})

it("der eigene Liedtext geht mit seiner Version vor, ein geleerter holt den alten nicht zurück", () => {
  const s = lied({ score: { ref: null, texts: [[0, "lyric", "Aus der Datei"]] } }), info = (version: number, text: string) => { const { lyrics, lyrics_version } = packageInfo(s, { from: 0, to: 6, keep: 6 }, 6, -14, [], { version, text }); return [lyrics, lyrics_version] }
  expect([info(0, ""), info(3, "[Verse]\nMein"), info(4, " \n")]).toEqual([["Aus der Datei", null], ["[Verse]\nMein", 3], [null, null]])
})
