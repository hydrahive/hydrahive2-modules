// Gruppen bedienen: Zeilen, Ablegen mit der Maus, Einklappen. Jeder Befehl ist genau ein Schritt im Verlauf.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Song } from "../types"
import { fold, folded, selectVisible } from "./folds"
import { colorGroup, dropGroup, intoGroup, nameGroup, newGroup, outOfGroup, runGroup } from "./groupActions"
import { itemOf, rowsOf } from "./rows"
import { select, selected } from "./selection"
import { useStudio } from "./store"
import { TimelineController } from "./timeline/controller"
import { hitBlock } from "./timeline/hit"
import { ROW_PITCH } from "./timeline/layout"
import { buildScene } from "./timeline/scene"
import { dropTrack, runTrack } from "./trackActions"

const muster = { name: "M", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [[0, 240, 60, 90]], events: [] }
const spur = (id: string) => ({
  id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, inserts: [], sends: {}, automation: [], instrument: { soundfont: "builtin", drums: false },
  parts: [{ id: `b-${id}`, pattern_id: "p", tick_start: 0, length: 1920, offset: 0, mute: false }],
})
const lied = (id: string) => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster }, tracks: ["a", "b", "c", "d"].map(spur), lyrics: { ref: null }, score: { ref: null },
}) as unknown as Song
const s = () => useStudio.getState()
const zeilen = () => rowsOf(s().song!, folded()).map(itemOf).join(" ").replaceAll("group ", "#")
const schritte = () => s().past.map((x) => x.label)
const teile = (id: string) => (s().song!.tracks.find((t) => t.id === id) as MidiTrack).parts.map((p) => p.id)

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied("s1"))
  newGroup(["b", "c"], "G")
})

describe("Gruppen bedienen", () => {
  it("jeder Befehl ist ein Schritt, Rückgängig führt ganz zurück", () => {
    expect(zeilen()).toBe("a #g1 b c d")
    nameGroup("g1", "Rhythmus")
    colorGroup("g1", "#f472b6")
    intoGroup(["a"], "g1")
    outOfGroup(["a"])
    runGroup("down", "g1")          // steht schon ganz oben
    expect(runGroup("double", "g1")).toBe("g2")
    expect(runGroup("ghost", "g1")).toBe("g3")
    runGroup("release", "g3")
    runGroup("delete", "g2")
    const namen = ["add", "rename", "color", "join", "leave", "move", "double", "ghost", "release", "delete"].map((x) => `group_${x}`)
    expect(schritte()).toEqual(namen)
    for (const _ of namen) s().undo()
    expect([zeilen(), "groups" in s().song!, s().past]).toEqual(["a b c d", false, []])
  })
  it("Spur ablegen: in der Gruppe, an ihrem Ende noch hinein oder schon dahinter", () => {
    dropTrack("a", 2)
    expect(zeilen()).toBe("#g1 a b c d")
    dropTrack("d", 4, true)
    expect(zeilen()).toBe("#g1 a b c d")
    expect(s().song!.tracks[3].group).toBe("g1")
    dropTrack("d", 5)
    expect(s().song!.tracks[3].group).toBeUndefined()
    dropTrack("d", 0)
    expect(zeilen()).toBe("d #g1 a b c")
  })
  it("eingeklappt: eine Zeile, Ablegen darauf hängt an, Verschieben geht darüber hinweg", () => {
    fold("g1", true)
    expect(zeilen()).toBe("a #g1 d")
    runTrack("down", "a")
    expect(zeilen()).toBe("#g1 a d")
    dropTrack("d", 1, true)
    expect(s().song!.tracks.map((t) => t.id).join("")).toBe("bcda")
    dropGroup("g1", 2)
    expect(zeilen()).toBe("a #g1")
  })
  it("Einklappen gehört dem Browser: kein Schritt, je Song eigen, versteckte Blöcke fallen aus der Auswahl", async () => {
    select(["b-a", "b-b"])
    const vorher = s().song
    fold("g1", true)
    expect([[...selected()], s().song === vorher, schritte()]).toEqual([["b-a"], true, ["group_add"]])
    useStudio.setState({ status: "saved", song: null })
    await s().adopt("p1", lied("s2"))
    expect(folded().size).toBe(0)
  })
  it("Zeitachse: Kopfzeile ohne eigene Blöcke, Ziehen über Eingeklapptes trifft die sichtbare Spur", () => {
    fold("g1", true)
    const z = new TimelineController()
    z.view = { scale: 0.1, scroll: 0, width: 1000 }
    z.scene = buildScene(s().song!, folded())
    expect(z.scene.lanes.map((l) => [l.members?.length ?? 0, l.nr])).toEqual([[0, 0], [2, -1], [0, 3]])
    expect(hitBlock(z.scene, z.view, 50, ROW_PITCH + 30)).toBeNull()
    const frei = { ctrl: false, shift: false, alt: false }
    z.blocks.down(50, 30, frei)
    z.blocks.move(50, ROW_PITCH + 60, frei)
    z.blocks.move(50, 2 * ROW_PITCH + 30, frei)
    z.blocks.up()
    expect([teile("a"), teile("b"), teile("d").sort()]).toEqual([[], ["b-b"], ["b-a", "b-d"]])
  })
})

describe("Blöcke in eingeklappten Gruppen", () => {
  it("„Alles auswählen“ nimmt nur, was zu sehen ist, und klappt nichts auf", () => {
    fold("g1", true)
    selectVisible()
    expect([...selected()]).toEqual(["b-a", "b-d"])
    expect(zeilen()).toBe("a #g1 d")
  })

  it("landet ein ausgewählter Block darin, geht die Gruppe auf", () => {
    fold("g1", true)
    select(["b-a"])
    expect(zeilen()).toBe("a #g1 d")
    s().change("move", (song) => ({
      ...song, tracks: song.tracks.map((t) => (t.kind !== "midi" ? t : t.id === "a" ? { ...t, parts: [] }
        : t.id === "b" ? { ...t, parts: [...t.parts, { ...t.parts[0], id: "b-a" }] } : t)),
    }))
    expect(zeilen()).toBe("a #g1 b c d")
    expect([...selected()]).toEqual(["b-a"])
  })
})
