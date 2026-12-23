// Blöcke mit der Maus bearbeiten, ohne Browser: Das Werkzeug bekommt eine Zeitachse aus dem offenen Song.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { deleteParts } from "../../edit/parts"
import type { MidiTrack, Part, Song } from "../../types"
import { select, selectAll, selected } from "../selection"
import { useStudio } from "../store"
import { TimelineController } from "./controller"
import { ROW_PITCH } from "./layout"
import { buildScene } from "./scene"

const BAR = 1920
const block = (id: string, pattern_id: string, tick_start: number, length = BAR): Part => ({ id, pattern_id, tick_start, length, offset: 0, mute: false })
const muster = (pitch: number) => ({ name: "M", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, notes: [[0, 240, pitch, 90]], events: [] })
const spur = (id: string, ...parts: Part[]) => ({ id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, parts })
/** Zeile 0: b1 b2, Zeile 1: Audio, Zeile 2: b3 */
const lied = (id = "s1") => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], sections: [],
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
    expect(wahl()).toEqual(["b1", "b2", "b3"])
    expect(z.blocks.cancel()).toBe(true)
    expect([wahl(), z.blocks.area, z.blocks.active]).toEqual([["b2", "b3"], null, false])
    expect(z.blocks.cancel()).toBe(false)
  })
  it("gehört nicht in den Verlauf, nach Löschen, Rückgängig und Songwechsel gibt es keine toten IDs", async () => {
    selectAll()
    expect([selected().size, s().past.length, s().status]).toEqual([3, 0, "saved"])
    s().change("x", (x) => deleteParts(x, ["b1"]))
    expect(wahl()).toEqual(["b2", "b3"])
    s().undo()
    expect(wahl()).toEqual(["b2", "b3"])
    s().change("title", (x) => ({ ...x, title: "neu" }))
    expect(wahl()).toEqual(["b2", "b3"])
    select(["b1", "fehlt"])
    expect(wahl()).toEqual(["b1"])
    useStudio.setState({ status: "saved" })
    await s().adopt("p1", lied("s2"))
    expect([teile(0)[0].id, wahl()]).toEqual(["b1", []])
  })
})
