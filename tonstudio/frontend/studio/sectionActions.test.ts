// Songablauf bedienen (C4): Verschieben, Verdoppeln und Löschen nehmen Spuren, Akkorde und Tempo mit, je ein Schritt.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Song } from "../types"
import { useEditNotice } from "./blockActions"
import { boundSection, dropSection, kindSection, linkSections, nameSection, newBounds, newSection, runSection } from "./sectionActions"
import { runsOf } from "./SectionFlow"
import { useStudio } from "./store"
import { TimelineController } from "./timeline/controller"
import { buildScene } from "./timeline/scene"

const T = 1920
const muster = (pitch: number) => ({ name: "M", kind: "notes", length: T, grid: { steps: 16, swing: 0 }, notes: [[0, 240, pitch, 90]], events: [] })
const block = (id: string, pattern_id: string, tick_start: number) => ({ id, pattern_id, tick_start, length: T, offset: 0, mute: false })
const spur = (id: string) => ({
  id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, inserts: [], sends: {}, automation: [], instrument: { soundfont: "builtin", drums: false },
  parts: ["a", "b", "c"].map((p, i) => block(`${id}${p}`, p, i * T)),
})
const teil = (id: string, i: number, kind = "verse") => ({ id, name: id.toUpperCase(), kind, tick_start: i * T, tick_end: (i + 1) * T, lyrics_section: null })
/** Drei Takte A B C auf zwei Spuren, jeder mit eigenem Akkord und Tempo */
const lied = () => ({
  id: "s1", title: "T", version: 1, bpm: 100, time_signature: "4/4", signature_map: [{ tick: 0, num: 4, den: 4 }],
  tempo_map: [100, 110, 120].map((bpm, i) => ({ tick: i * T, bpm })), chords: ["C", "F", "G"].map((name, i) => ({ tick: i * T, name })),
  sections: [teil("a", 0), teil("b", 1), teil("c", 2)], patterns: { a: muster(60), b: muster(62), c: muster(64) }, tracks: [spur("x"), spur("y")],
  lyrics: { ref: null }, score: { ref: null },
}) as unknown as Song

const s = () => useStudio.getState()
const lies = () => s().song!
const schritte = () => s().past.map((x) => x.label)
/** Je Abschnitt: Name, Muster beider Spuren, Akkord, Tempo */
const takte = () => lies().sections.map(({ name, tick_start }) => [
  name, ...lies().tracks.map((t) => (t as MidiTrack).parts.find((p) => p.tick_start === tick_start)?.pattern_id),
  lies().chords.findLast((c) => c.tick <= tick_start)?.name, lies().tempo_map.findLast((p) => p.tick <= tick_start)?.bpm,
].join(" "))
const [A, B, C] = ["A a a C 100", "B b b F 110", "C c c G 120"]

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
})

describe("Songablauf (C4)", () => {
  it("Liedtext zuordnen: alles zusammen ist ein Schritt, Gleiches keiner", () => {
    linkSections({ a: "verse 1", c: "chorus" })
    linkSections({ a: "verse 1" })
    expect([lies().sections.map((x) => x.lyrics_section), schritte()]).toEqual([["verse 1", null, "chorus"], ["section_lyrics"]])
    s().undo()
    expect(lies().sections.map((x) => x.lyrics_section)).toEqual([null, null, null])
  })
  it("verschieben, verdoppeln, löschen: alle Spuren, Akkorde und Tempi wandern mit, je ein Schritt", () => {
    expect(takte()).toEqual([A, B, C])
    dropSection("c", 0)
    expect(takte()).toEqual([C, A, B])
    dropSection("c", 3)
    expect(takte()).toEqual([A, B, C])
    runSection("later", "a")
    expect(takte()).toEqual([B, A, C])
    runSection("earlier", "a")
    expect(takte()).toEqual([A, B, C])
    runSection("double", "b")
    expect(takte()).toEqual([A, B, B, C])
    runSection("delete", "a")
    expect(takte()).toEqual([B, B, C])
    expect(schritte()).toEqual(["section_move", "section_move", "section_move", "section_move", "section_double", "section_delete"])
    for (let i = 0; i < 6; i++) s().undo()
    expect([takte(), s().past]).toEqual([[A, B, C], []])
  })

  it("nur die Markierung löschen lässt Noten, Akkorde und Tempo stehen", () => {
    const { tracks, chords, tempo_map } = lies()
    runSection("marker", "b")
    expect(lies().sections.map((x) => x.id)).toEqual(["a", "c"])
    expect([lies().tracks === tracks, lies().chords === chords, lies().tempo_map === tempo_map, schritte()]).toEqual([true, true, true, ["section_marker"]])
  })

  it("am Rand und in der eigenen Lücke geschieht nichts", () => {
    runSection("earlier", "a")
    runSection("later", "c")
    dropSection("b", 1)
    dropSection("b", 2)
    runSection("delete", "fehlt")
    expect(schritte()).toEqual([])
  })
})

describe("Abschnitte anlegen und ändern", () => {
  it("Loop-Bereich, sonst ab dem Takt der Abspielstelle bis zum nächsten Abschnitt oder Songende", () => {
    const leer = { ...lies(), sections: [] }
    expect(newBounds(leer, 2000, { from: 480, to: 960 })).toEqual({ tick_start: 480, tick_end: 960 })
    expect(newBounds(leer, 2000, null)).toEqual({ tick_start: T, tick_end: 3 * T })
    expect(newBounds({ ...leer, sections: [lies().sections[2]] }, 100, null)).toEqual({ tick_start: 0, tick_end: 2 * T })
    expect(newBounds({ ...leer, tracks: [] }, 0, null)).toEqual({ tick_start: 0, tick_end: 8 * T })
    // Hinter dem letzten Block geht es trotzdem
    expect(newBounds(leer, 3 * T, null)).toEqual({ tick_start: 3 * T, tick_end: 11 * T })
  })

  it("beginnt an der Abspielstelle schon ein Abschnitt, kommt ein Hinweis statt einer Änderung; mitten darin teilt der neue ihn", () => {
    expect(newSection(T + 100, null)).toBeUndefined()
    expect([useEditNotice.getState().hint, schritte()]).toEqual(["section", []])
    runSection("marker", "b")
    boundSection("a", { tick_end: 2 * T })
    newSection(T + 100, null)
    expect(lies().sections.map((x) => [x.name, x.tick_start, x.tick_end])).toEqual([["A", 0, T], ["", T, 2 * T], ["C", 2 * T, 3 * T]])
    expect(useEditNotice.getState().hint).toBeNull()
  })

  it("anlegen, umbenennen, Art und Grenze sind je ein Schritt", () => {
    const id = newSection(0, { from: 3 * T, to: 4 * T })!
    nameSection(id, "Schluss")
    kindSection(id, "outro")
    boundSection(id, { tick_end: 5 * T })
    expect(lies().sections.at(-1)).toMatchObject({ id, name: "Schluss", kind: "outro", tick_start: 3 * T, tick_end: 5 * T })
    expect(schritte()).toEqual(["section_add", "section_rename", "section_kind", "section_resize"])
  })

  it("Grenze ziehen: Vorschau, Abbruch lässt alles, Loslassen ist ein Schritt, der Inhalt bleibt", () => {
    const z = new TimelineController()
    z.view = { scale: 0.1, scroll: 0, width: 1000 }
    z.scene = buildScene(lies())
    z.setSnap("beat")
    const { tracks } = lies()
    expect(z.sections.down(100)).toBe(false)
    const ziehen = () => {
      expect(z.sections.down(190)).toBe(true)
      z.sections.move(200, false)
      z.sections.move(290, false)
    }
    ziehen()
    expect(z.sections.preview!.map((x) => [x.id, x.tick_start, x.tick_end])).toEqual([["a", 0, 2880], ["b", 2880, 2 * T], ["c", 2 * T, 3 * T]])
    z.sections.cancel()
    z.sections.up()
    expect([z.sections.preview, schritte()]).toEqual([null, []])
    ziehen()
    z.sections.up()
    expect([lies().sections[0].tick_end, lies().sections[1].tick_start, lies().tracks === tracks, schritte()]).toEqual([2880, 2880, true, ["section_resize"]])
  })

  it("gleiche Abschnitte in Folge zählen zusammen", () => {
    const folge = [["R", "chorus"], ["R", "chorus"], ["S", "verse"], ["R", "chorus"]].map(([name, kind]) => ({ name, kind })) as Song["sections"]
    expect(runsOf(folge)).toEqual([{ nth: 1, of: 2 }, { nth: 2, of: 2 }, { nth: 1, of: 1 }, { nth: 1, of: 1 }])
  })
})
