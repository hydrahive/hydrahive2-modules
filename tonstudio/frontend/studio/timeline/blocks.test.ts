// Blöcke mit der Maus bearbeiten, ohne Browser: Das Werkzeug bekommt eine Zeitachse aus dem offenen Song.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { flattenSong } from "../../core/flatten"
import { LIMITS } from "../../edit/limits"
import { deleteParts } from "../../edit/parts"
import type { MidiTrack, Part, Song } from "../../types"
import { runAction, useEditNotice } from "../blockActions"
import { failureText } from "../failure"
import { select, selectAll, selected } from "../selection"
import { position, seek } from "../player"
import { useSounds } from "../soundStore"
import { useStudio } from "../store"
import { TimelineController } from "./controller"
import { ROW_PITCH } from "./layout"
import { buildScene } from "./scene"

const BAR = 1920
const block = (id: string, pattern_id: string, tick_start: number, length = BAR): Part => ({ id, pattern_id, tick_start, length, offset: 0, mute: false })
const muster = (pitch: number) => ({ name: "M", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, notes: [[0, 240, pitch, 90]], events: [] })
const spur = (id: string, ...parts: Part[]) => ({ id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, parts, instrument: { soundfont: "builtin", bank: 0, program: 0, drums: id === "c", drum_map: "gm" } })
/** Zeile 0: b1 b2, Zeile 1: Audio, Zeile 2: b3 */
const lied = (id = "s1") => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster(60), q: muster(62) },
  tracks: [spur("a", block("b1", "p", 0), block("b2", "q", BAR)), { id: "x", kind: "audio", mute: false, solo: false, clips: [{ id: "k", source_rel: "a.mp3", t_start: 0, src_start: 0, src_end: 2 }] }, spur("c", block("b3", "p", 0))],
}) as unknown as Song

const s = () => useStudio.getState()
const teile = (i: number) => (s().song!.tracks[i] as MidiTrack).parts
const wahl = () => [...selected()].sort()
const frei = { ctrl: false, shift: false, alt: false }
let z: TimelineController
/** 0,1 Pixel je Tick: Ein Takt ist 192 Pixel breit. */
const zeile = (i: number) => i * ROW_PITCH + 30
const klick = (x: number, i: number, taste = {}) => { z.blocks.down(x, zeile(i), { ...frei, ...taste }); z.blocks.up() }
/** Drückt und zieht, lässt aber noch nicht los. */
const ziehen = (von: [number, number], nach: [number, number], taste = {}) => {
  const h = { ...frei, ...taste }
  z.blocks.down(von[0], zeile(von[1]), h)
  z.blocks.move((von[0] + nach[0]) / 2, zeile((von[1] + nach[1]) / 2), h)
  z.blocks.move(nach[0], zeile(nach[1]), h)
}

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  z = new TimelineController()
  z.view = { scale: 0.1, scroll: 0, width: 1000 }
  z.scene = buildScene(s().song!)
  select([])
})

describe("Auswahl", () => {
  it("Klick, Strg-Klick schaltet um, Umschalt-Klick nimmt dazu, Klick ins Leere hebt auf", () => {
    klick(50, 0)
    expect(wahl()).toEqual(["b1"])
    klick(250, 0, { ctrl: true })
    klick(50, 2, { shift: true })
    klick(50, 2, { shift: true })
    expect(wahl()).toEqual(["b1", "b2", "b3"])
    klick(50, 0, { ctrl: true })
    expect(wahl()).toEqual(["b2", "b3"])
    klick(250, 0)
    expect(wahl()).toEqual(["b2"])
    klick(900, 0, { shift: true })
    expect(wahl()).toEqual(["b2"])
    klick(900, 0)
    expect(wahl()).toEqual([])
  })
  it("Audio-Clips und die Fugen zwischen den Zeilen sind kein Block", () => {
    klick(50, 1)
    z.blocks.down(50, ROW_PITCH - 2, frei)
    z.blocks.up()
    expect(wahl()).toEqual([])
  })
  it("Rahmen über mehrere Spuren, mit Strg zusätzlich, Abbruch stellt die alte Auswahl her", () => {
    ziehen([500, 0], [300, 0])
    z.blocks.up()
    expect(wahl()).toEqual(["b2"])
    ziehen([400, 2], [100, 2], { ctrl: true })
    z.blocks.up()
    expect(wahl()).toEqual(["b2", "b3"])
    ziehen([500, 0], [150, 2])
    expect(z.blocks.area).toMatchObject({ from: 1500, to: 5000 })
    expect(wahl()).toEqual(["b1", "b2", "b3", "k"])
    expect(z.blocks.cancel()).toBe(true)
    expect([wahl(), z.blocks.area, z.blocks.active]).toEqual([["b2", "b3"], null, false])
    expect(z.blocks.cancel()).toBe(false)
  })
  it("gehört nicht in den Verlauf, nach Löschen, Rückgängig und Songwechsel gibt es keine toten IDs", async () => {
    selectAll()
    expect([selected().size, s().past.length, s().status]).toEqual([4, 0, "saved"])
    s().change("x", (x) => deleteParts(x, ["b1"]))
    expect(wahl()).toEqual(["b2", "b3", "k"])
    s().undo()
    expect(wahl()).toEqual(["b2", "b3", "k"])
    s().change("title", (x) => ({ ...x, title: "neu" }))
    expect(wahl()).toEqual(["b2", "b3", "k"])
    select(["b1", "fehlt"])
    expect(wahl()).toEqual(["b1"])
    useStudio.setState({ status: "saved" })
    await s().adopt("p1", lied("s2"))
    expect([teile(0)[0].id, wahl()]).toEqual(["b1", []])
  })
})

describe("Ziehen", () => {
  const lage = (i: number) => teile(i).map((p) => [p.id, p.tick_start, p.length])
  const klang = () => flattenSong(s().song!)
  it("verschiebt mit Raster, erst beim Loslassen und als ein Schritt", () => {
    const vorher = s().song
    ziehen([50, 0], [160, 0])
    expect(s().song).toBe(vorher)
    expect(z.blocks.preview?.scene.lanes[0].blocks[0]).toMatchObject({ id: "b1", start: 1080 })
    z.blocks.up()
    expect(lage(0)).toEqual([["b1", 1080, BAR], ["b2", BAR, BAR]])
    expect([s().past.map((x) => x.label), z.blocks.preview, wahl()]).toEqual([["move"], null, ["b1"]])
    s().undo()
    expect(s().song!.tracks).toBe(vorher!.tracks)
  })
  it("festes Raster und mit Alt ohne Raster", () => {
    z.setSnap("bar")
    ziehen([50, 0], [160, 0]); z.blocks.up()
    expect(teile(0)[0].tick_start).toBe(BAR)
    s().undo()
    ziehen([50, 0], [160, 0], { alt: true }); z.blocks.up()
    expect(teile(0)[0].tick_start).toBe(1100)
    // Nur senkrecht: Der Block bleibt neben dem Raster
    z.scene = buildScene(s().song!)
    ziehen([150, 0], [151, 2]); z.blocks.up()
    expect(lage(2)).toEqual([["b3", 0, BAR], ["b1", 1100, BAR]])
    z.setSnap("auto")
  })
  it("eine Auswahl über mehrere Spuren bleibt zusammen, Audiospuren werden übersprungen", () => {
    klick(50, 0)
    klick(250, 0, { ctrl: true })
    ziehen([250, 0], [442, 1]); z.blocks.up()          // über der Audiospur: noch die alte Zeile
    expect(lage(0)).toEqual([["b1", BAR, BAR], ["b2", 2 * BAR, BAR]])
    z.scene = buildScene(s().song!)
    ziehen([442, 0], [442, 2]); z.blocks.up()
    expect([lage(0), lage(2).map((x) => x[0])]).toEqual([[], ["b3", "b1", "b2"]])
  })
  it("Esc bricht ab, ohne den Song zu ändern, ebenso ein Zug zurück an den Anfang", () => {
    const vorher = s().song
    ziehen([50, 0], [400, 2])
    expect(z.blocks.active).toBe(true)
    z.blocks.cancel()
    z.blocks.up()
    ziehen([50, 0], [400, 0])
    z.blocks.move(50, zeile(0), frei)
    z.blocks.up()
    expect([s().song === vorher, s().past.length, s().status]).toEqual([true, 0, "saved"])
  })
  it("Anfang und Ende: rastet ein, kürzt bis auf einen Rasterschritt, wiederholt über das Pattern hinaus", () => {
    ziehen([190, 0], [400, 0]); z.blocks.up()
    expect(lage(0)[0]).toEqual(["b1", 0, 4080])
    s().undo()
    ziehen([194, 0], [250, 0]); z.blocks.up()
    expect(lage(0)[1]).toEqual(["b2", 2520, 1320])
    s().undo()
    ziehen([380, 0], [10, 0]); z.blocks.up()
    expect(lage(0)[1]).toEqual(["b2", BAR, 120])
    expect(s().past.map((x) => x.label)).toEqual(["resize"])
  })
  it("Strg kopiert, mit Umschalt als Geister-Kopie; es zählt, was beim Loslassen gehalten wird", () => {
    ziehen([50, 0], [434, 0], { ctrl: true })
    expect(z.blocks.preview?.scene.lanes[0].blocks).toHaveLength(3)
    z.blocks.up()
    expect(teile(0)[2]).toMatchObject({ id: "b4", tick_start: 2 * BAR })
    expect(["p", "q"]).not.toContain(teile(0)[2].pattern_id)
    expect(wahl()).toEqual(["b4"])
    s().undo()
    ziehen([50, 0], [434, 0])
    z.blocks.hold({ ...frei, ctrl: true, shift: true })
    z.blocks.up()
    expect([teile(0)[2].pattern_id, s().past.map((x) => x.label)]).toEqual(["p", ["ghost"]])
    expect(buildScene(s().song!).lanes[0].blocks.map((b) => b.shared)).toEqual([true, false, true])
  })
  it("Kopie auf der Stelle legt nichts doppelt ab", () => {
    ziehen([50, 0], [54, 0], { ctrl: true }); z.blocks.up()
    ziehen([50, 0], [10, 0], { ctrl: true }); z.blocks.up()
    expect([teile(0).length, s().past.length]).toEqual([2, 0])
  })
  it("neben dem Rand rollt der Ausschnitt weiter, auch über das Songende hinaus", () => {
    z.view = { scale: 1000 / (4 * BAR), scroll: 0, width: 1000 }
    ziehen([260, 0], [1080, 0])
    for (let i = 0; i < 50; i++) expect(z.blocks.pull()).toBe(true)
    expect(z.view.scroll).toBeGreaterThan(900)
    z.blocks.up()
    expect(teile(0)[1].tick_start).toBeGreaterThan(8 * BAR)
    expect(z.blocks.pull()).toBe(false)
  })
  it("zu viele Blöcke: Meldung statt halbem Ergebnis", () => {
    const voll = Array.from({ length: LIMITS.parts - 1 }, (_, i) => block(`b${i + 10}`, "p", i * BAR))
    s().change("x", (x) => ({ ...x, tracks: [{ ...x.tracks[0], parts: voll } as MidiTrack, ...x.tracks.slice(1)] }))
    z.scene = buildScene(s().song!)
    const vorher = s().song
    ziehen([50, 0], [434, 0], { ctrl: true })
    expect(z.blocks.preview).toBeNull()
    z.blocks.up()
    expect(s().song).toBe(vorher)
    expect(failureText(useEditNotice.getState().error, "de", "")).toContain("Mehr als 2.000 Blöcke")
    runAction("ghost", 0)
    expect([s().song === vorher, s().past.length]).toEqual([true, 1])
    s().undo()
    expect(useEditNotice.getState().error).toBeNull()
  })

  describe("Malen", () => {
    beforeEach(() => z.setPen(true))
    it("füllt ganze Rasterfelder, erst beim Loslassen, ein Schritt, danach ausgewählt", () => {
      z.setSnap("beat")
      ziehen([400, 0], [500, 0])
      expect([teile(0).length, z.blocks.preview?.scene.lanes[0].blocks[2]]).toMatchObject([2, { start: 2 * BAR, end: 5280 }])
      z.blocks.up()
      expect(lage(0)[2]).toEqual(["b4", 2 * BAR, 1440])
      expect(s().song!.patterns[teile(0)[2].pattern_id]).toMatchObject({ kind: "notes", length: 1440, notes: [], events: [] })
      expect([wahl(), s().past.map((x) => x.label), z.blocks.preview]).toEqual([["b4"], ["paint"], null])
      s().undo()
      z.scene = buildScene(s().song!)
      ziehen([500, 0], [400, 0], { alt: true }); z.blocks.up()
      expect(lage(0)[2]).toEqual(["b4", 4000, 1000])
      z.setSnap("auto")
    })
    it("Blöcke begrenzen den Strich, Esc bricht ab, Klick und Doppelklick malen einen Takt", () => {
      z.setSnap("beat")
      ziehen([600, 0], [100, 0]); z.blocks.up()
      expect(lage(0)[2]).toEqual(["b4", 2 * BAR, 2400])
      s().undo()
      z.scene = buildScene(s().song!)
      const vorher = s().song
      ziehen([600, 0], [700, 0])
      expect(z.blocks.cancel()).toBe(true)
      z.blocks.up()
      expect(s().song).toBe(vorher)
      klick(700, 2)
      expect([lage(2)[1], s().song!.patterns[teile(2)[1].pattern_id].kind]).toEqual([["b4", 3 * BAR, BAR], "drums"])
      z.setPen(false)
      z.blocks.double(420, zeile(0))
      expect(lage(0)[2]).toEqual(["b5", 2 * BAR, BAR])
      z.scene = buildScene(s().song!)
      const danach = s().song
      z.blocks.double(420, zeile(0))
      z.blocks.double(700, zeile(1))
      expect(s().song).toBe(danach)
      z.setSnap("auto")
    })
    it("stört nicht: Blöcke bleiben greifbar, Strg zieht den Rahmen, die Audiospur nimmt nichts an", () => {
      ziehen([50, 0], [434, 0]); z.blocks.up()
      expect(s().past.map((x) => x.label)).toEqual(["move"])
      s().undo()
      z.scene = buildScene(s().song!)
      ziehen([500, 0], [150, 2], { ctrl: true }); z.blocks.up()
      expect([wahl(), s().past.length]).toEqual([["b1", "b2", "b3", "k"], 0])
      ziehen([500, 1], [700, 1]); z.blocks.up()
      z.setPen(false)
      ziehen([500, 0], [300, 0]); z.blocks.up()
      expect([wahl(), s().past.length]).toEqual([["b2"], 0])
    })
  })

  describe("Befehle", () => {
    it("Geister-Kopie auf mehreren Spuren: Eine Änderung klingt in allen, nach dem Lösen nur noch in den anderen", () => {
      select(["b1", "b3"])
      runAction("ghost", 0)
      expect(wahl()).toHaveLength(2)
      expect([teile(0)[2], teile(2)[1]]).toMatchObject([{ pattern_id: "p", tick_start: BAR }, { pattern_id: "p", tick_start: BAR }])
      const neueNote = () => s().change("x", (x) => ({ ...x, patterns: { ...x.patterns, p: { ...x.patterns.p, notes: [...x.patterns.p.notes, [960, 100, 99, 100]] } } }))
      const hoch = () => klang().map((t) => t.events.filter((e) => e.type === "on" && e.pitch === 99).length)
      neueNote()
      expect(hoch()).toEqual([2, 2])
      s().undo()
      const davor = klang()
      select([teile(0)[2].id])
      runAction("release", 0)
      expect(klang()).toEqual(davor)
      neueNote()
      expect(hoch()).toEqual([1, 2])
      expect(s().past.map((x) => x.label)).toEqual(["ghost", "release", "x"])
    })
    it("teilen, kleben, stumm und löschen, je ein Schritt", () => {
      const davor = klang()
      select(["b1", "b2", "b3"])
      runAction("split", 960)
      expect(lage(0)).toEqual([["b1", 0, 960], ["b4", 960, 960], ["b2", BAR, BAR]])
      select(["b1", "b4"])
      runAction("glue", 0)
      expect([lage(0)[0], klang()]).toEqual([["b1", 0, BAR], davor])
      runAction("mute", 0)
      expect(teile(0).map((p) => p.mute)).toEqual([true, false])
      selectAll()
      runAction("mute", 0)
      expect(teile(0).every((p) => p.mute)).toBe(true)
      runAction("mute", 0)
      expect(teile(0).some((p) => p.mute)).toBe(false)
      runAction("delete", 0)
      expect([lage(0), lage(2), wahl()]).toEqual([[], [], ["k"]])
      expect(s().past.map((x) => x.label)).toEqual(["split", "glue", "block_mute", "block_mute", "block_mute", "delete"])
    })
    it("ausschneiden und einfügen: je ein Schritt, der Abspielstrich rückt weiter, auch in einen anderen Song", async () => {
      select(["b1", "b3"])
      runAction("cut", 0)
      expect([lage(0), lage(2), wahl()]).toEqual([[["b2", BAR, BAR]], [], []])
      seek(BAR)
      runAction("paste", position())
      expect([teile(0)[1].tick_start, teile(2)[0].tick_start, position(), selected().size]).toEqual([BAR, BAR, 2 * BAR, 2])
      runAction("paste", position())
      expect(teile(0).map((p) => p.tick_start)).toEqual([BAR, BAR, 2 * BAR])
      expect(s().past.map((x) => x.label)).toEqual(["cut", "paste", "paste"])
      s().undo()
      expect(teile(0)).toHaveLength(2)
      useStudio.setState({ status: "saved" })
      await s().adopt("p1", lied("s2"))
      const vorher = s().song!.patterns
      runAction("paste", 4 * BAR)
      expect([teile(0)[2].tick_start, teile(2)[1].tick_start, s().past.length]).toEqual([4 * BAR, 4 * BAR, 1])
      expect([s().song!.patterns.p === vorher.p, ["p", "q"].includes(teile(0)[2].pattern_id)]).toEqual([true, false])
    })
    it("in ein anderes Projekt: Eigene Klangbank fehlt dort, der Song bleibt speicherbar und sagt es", async () => {
      const mit = (id: string, tracks: Song["tracks"]) => ({ ...lied(id), tracks })
      const eigen = { ...spur("a", block("b1", "p", 0)), instrument: { soundfont: "eigen", bank: 0, program: 5, drums: false, drum_map: "gm" } } as unknown as MidiTrack
      const klaenge = () => s().song!.tracks.map((t) => (t as MidiTrack).instrument.soundfont)
      useSounds.setState({ projectId: "", banks: null })
      await s().adopt("p1", mit("s1", [eigen]))
      select(["b1"])
      runAction("copy", 0)
      await s().adopt("p1", mit("s2", []))
      runAction("paste", 0)
      expect([klaenge(), useEditNotice.getState().hint]).toEqual([["eigen"], null])
      useStudio.setState({ status: "saved" })
      await s().adopt("p2", mit("s3", []))
      runAction("paste", 0)
      expect([klaenge(), useEditNotice.getState().hint]).toEqual([["builtin"], "paste_bank"])
    })
    it("kopieren ändert nichts am Song und steht nicht im Verlauf", () => {
      const vorher = s().song
      select(["b2"])
      runAction("copy", 0)
      expect([s().song === vorher, s().past.length, wahl()]).toEqual([true, 0, ["b2"]])
    })
    it("geht etwas nicht, steht da warum, und der Verlauf bleibt leer", () => {
      select(["b2"])
      for (const befehl of ["split", "glue", "release"] as const) {
        runAction(befehl, 5000)
        expect(useEditNotice.getState().hint).toBe(befehl)
      }
      runAction("double", 0)
      expect([useEditNotice.getState().hint, s().past.length, teile(0).length]).toEqual([null, 1, 3])
    })
  })
})
