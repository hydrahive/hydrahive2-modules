// Tonleiter-Hilfe, Akkord-Werkzeug und Hintergrund-Spuren an der Pianorolle, ohne Browser.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { moveInScale, scaleSteps, type Scale } from "../../../edit/scales"
import type { MidiTrack, Note, Part, Song } from "../../../types"
import { useStudio } from "../../store"
import { chooseAllNotes } from "../noteActions"
import { nudge } from "../noteKeyActions"
import { chosenNotes } from "../noteSelection"
import { PianoController } from "../pianoController"
import { buildRoll } from "../roll"
import { ghostLayers, MAX_GHOSTS } from "./ghosts"
import { harmonyOf, pickGhosts, useHarmony } from "./harmonyStore"

const BAR = 1920
const C_DUR: Scale = { root: 0, kind: "major" }
const spur = (id: string, parts: Partial<Part>[], extra = {}, drums = false) => ({
  id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums, drum_map: "gm" },
  parts: parts.map((p, i) => ({ id: `${id}${i}`, tick_start: 0, length: BAR, offset: 0, mute: false, ...p })), ...extra,
})
const muster = (notes: Note[], length = BAR) => ({ name: "M", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] })
const lied = (notes: Note[], key: string | null, extra: { patterns?: object; tracks?: object[]; own?: object } = {}, id = "s1") => ({
  id, title: "T", version: 1, key, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster(notes), ...extra.patterns }, tracks: [spur("a", [{ pattern_id: "p" }], extra.own), ...(extra.tracks ?? [])],
}) as unknown as Song

const s = () => useStudio.getState()
const noten = () => s().song!.patterns.p.notes
const schritte = () => s().past.map((x) => x.label)
const eigene = () => s().song!.tracks[0] as MidiTrack
const rolle = () => buildRoll(s().song!, eigene(), eigene().parts[0])
const harmonie = () => harmonyOf(useHarmony.getState(), s().song, eigene())
const START = { mode: "off", own: null, shape: "scale", inversion: 0, ghosts: "off" } as const
let c: PianoController
let gehoert: number[][]
const zeige = () => { c.setRoll(rolle()); c.setHarmony(harmonie(), []) }
const y = (pitch: number) => (127 - pitch + 0.5) * c.row - c.top
const x = (tick: number) => tick * c.view.scale
const halt = (alt: boolean, ctrl = false) => ({ ctrl, shift: false, alt })
function zug(von: [number, number], bis: [number, number], alt = false, ctrl = false) {
  c.tool.down(x(von[0]), y(von[1]), halt(alt, ctrl)); c.tool.move(x(bis[0]), y(bis[1]), halt(alt, ctrl)); c.tool.up(); zeige()
}
const klick = (tick: number, pitch: number, alt = false) => { c.tool.down(x(tick), y(pitch), halt(alt)); c.tool.up(); zeige() }
async function neu(song: Song, harmony: Partial<ReturnType<typeof useHarmony.getState>> = {}) {
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", song)
  useHarmony.setState({ ...START, ...harmony })
  gehoert = []
  c = new PianoController()
  c.sound = (pitches) => void gehoert.push([pitches].flat())
  c.setSnap("beat")
  c.view = { scale: 0.2, scroll: 0, width: 400 }
  c.height = 400
  zeige()
  c.view = { scale: 0.2, scroll: 0, width: 400 }
  c.top = 700
}

beforeEach(() => void vi.useFakeTimers())

describe("Welche Leiter gilt", () => {
  it("die des Songs, eine eigene geht vor, beim Schlagzeug keine", async () => {
    await neu(lied([], "D minor"), { mode: "shade" })
    expect(harmonie()).toMatchObject({ shown: { root: 2, kind: "minor" }, snap: null })
    useHarmony.setState({ mode: "snap", own: C_DUR })
    expect(harmonie()).toMatchObject({ shown: C_DUR, snap: C_DUR, chord: { scale: C_DUR } })
    await neu(lied([], "D minor", { own: { instrument: { drums: true } } }), { mode: "snap" })
    expect([harmonie().shown, harmonie().snap]).toEqual([null, null])
  })
  it("bei einer transponierten Spur zählt, was klingt", async () => {
    await neu(lied([], "C major", { own: { transpose: 2 } }), { mode: "shade" })
    expect(harmonie().shown).toEqual({ root: 10, kind: "major" })
  })
  it("ein anderer Song vergisst die eigene Leiter und die einzelne Spur, nicht „alle Spuren“", async () => {
    await neu(lied([], null), { own: C_DUR, ghosts: "b" })
    await s().adopt("p1", lied([], null, {}, "s2"))
    expect(useHarmony.getState()).toMatchObject({ own: null, ghosts: "off" })
    pickGhosts("all")
    await s().adopt("p1", lied([], null, {}, "s3"))
    expect(useHarmony.getState().ghosts).toBe("all")
  })
})

describe("Einrasten", () => {
  it("Zeichnen und Pinsel treffen Leitertöne, mit Alt jeden, ohne Einrasten auch", async () => {
    await neu(lied([], "C major"), { mode: "snap" })
    c.setTool("pen"); klick(100, 61); klick(600, 61, true)
    c.setTool("brush"); klick(1100, 66)
    expect(noten().map((n) => n[2])).toEqual([60, 61, 65])
    useHarmony.setState({ mode: "shade" }); zeige()
    c.setTool("pen"); klick(1600, 61)
    expect(noten()[3][2]).toBe(61)
  })
  it("Ziehen bleibt in der Leiter: Aus einem Dreiklang wird der nächste, mit Alt gelten Halbton und genaue Zeit", async () => {
    const akkord: Note[] = [[0, 480, 60, 90], [0, 480, 64, 90], [0, 480, 67, 90]]
    await neu(lied(akkord, "C major"), { mode: "snap" })
    chooseAllNotes("p")
    zug([200, 60], [200, 62])
    expect([noten().map((n) => n[2]), schritte()]).toEqual([[62, 65, 69], ["note_move"]])
    zug([200, 62], [700, 61], true)
    expect(noten().map((n) => [n[0], n[2]])).toEqual([[500, 61], [500, 64], [500, 68]])
  })
  it("mit Strg entsteht eine Kopie in der Leiter, ohne Weg keine", async () => {
    const A: Note = [0, 480, 60, 90]
    await neu(lied([A], "C major"), { mode: "snap" })
    zug([200, 60], [200, 64], false, true)
    expect([noten()[0] === A, noten().length, noten()[1][2], chosenNotes().size]).toEqual([true, 2, 64, 1])
    c.tool.down(x(200), y(60), halt(false, true)); c.tool.move(x(230), y(60), halt(false, true)); c.tool.move(x(200), y(60), halt(false, true)); c.tool.up()
    expect(noten().length).toBe(2)
  })
  it("Pfeiltasten gehen in Leiterstufen, die Oktave bleibt eine Oktave", async () => {
    await neu(lied([[0, 480, 64, 90]], "C major"), { mode: "snap" })
    chooseAllNotes("p")
    nudge(c, 0, 1); expect(noten()[0][2]).toBe(65)
    nudge(c, 0, 12); expect(noten()[0][2]).toBe(77)
  })
  it("`scaleSteps` passt zu `moveInScale`", () => {
    for (let from = 0; from < 128; from++) for (const to of [from - 13, from - 1, from, from + 1, from + 2, from + 12]) {
      if (to < 0 || to > 127) continue
      const steps = scaleSteps(C_DUR, from, to)
      const note: Note = [0, 1, from, 1]
      const [moved] = moveInScale({ ...muster([note]) } as never, new Set([note]), C_DUR, steps).notes
      expect(Math.abs(moved[2] - to)).toBeLessThanOrEqual(1)
      if (to > from) expect(moved[2]).toBeLessThanOrEqual(to)
      if (to < from) expect(moved[2]).toBeGreaterThanOrEqual(to)
    }
  })
})

describe("Akkord-Werkzeug", () => {
  it("ein Klick ist ein Schritt mit allen Tönen, sie erklingen zusammen und sind ausgewählt", async () => {
    await neu(lied([], "C major"))
    c.setTool("chord"); klick(500, 62)
    expect(noten()).toEqual([[480, 480, 62, 100], [480, 480, 65, 100], [480, 480, 69, 100]])
    expect([schritte(), gehoert, chosenNotes().size]).toEqual([["note_chord"], [[62, 65, 69]], 3])
  })
  it("Ziehen macht ihn länger, Art und Umkehrung gelten, Esc lässt nichts zurück", async () => {
    await neu(lied([], null), { shape: "m", inversion: 1 })
    c.setTool("chord")
    c.tool.down(x(100), y(60), halt(false)); c.tool.move(x(1000), y(75), halt(false))
    expect([c.tool.preview!.shown.length, noten().length]).toEqual([3, 0])
    c.tool.cancel(); expect(schritte()).toEqual([])
    zug([100, 60], [1000, 75])
    expect(noten()).toEqual([[0, 1440, 63, 100], [0, 1440, 67, 100], [0, 1440, 72, 100]])
  })
  it("hinter dem Block und beim Doppelklick entsteht nichts weiter, vorhandene Noten lassen sich ziehen", async () => {
    await neu(lied([[0, 480, 60, 90]], "C major"))
    c.setTool("chord")
    c.view = { ...c.view, scale: 0.1 }
    klick(2400, 60); c.tool.double(x(960), y(70))
    expect([schritte(), gehoert]).toEqual([[], []])
    zug([200, 60], [200, 62])
    expect([noten().length, noten()[0][2], schritte()]).toEqual([1, 62, ["note_move"]])
  })
})

describe("Hintergrund-Spuren", () => {
  const andere = (parts: Partial<Part>[], notes: Note[], length = BAR, extra = {}, drums = false) =>
    ({ patterns: { q: muster(notes, length) }, tracks: [spur("b", parts.map((p) => ({ pattern_id: "q", ...p })), extra, drums)] })
  const zu = (pick = "all") => ghostLayers(s().song!, rolle(), pick).flatMap((l) => l.notes)

  it("was gleichzeitig klingt, in Ticks des geöffneten Blocks; keine, alle oder eine Spur", async () => {
    await neu(lied([], null, andere([{ tick_start: 960 }], [[0, 240, 50, 80], [480, 240, 52, 80]])))
    expect(zu()).toEqual([[960, 240, 50, 80], [1440, 240, 52, 80]])
    expect([zu("b").length, zu("off").length, zu("weg").length, zu("a").length]).toEqual([2, 0, 0, 0])
  })
  it("Schleife, Versatz und Blockende", async () => {
    await neu(lied([], null, andere([{ length: 1200, offset: 240 }], [[0, 100, 50, 80], [240, 480, 52, 80]], 480)))
    // Durchläufe ab −240, 240, 720 und 1200. Der letzte klingt nicht mehr: Der Block endet bei 1200.
    expect(zu().map((n) => [n[0], n[1], n[2]])).toEqual([[0, 480, 52], [240, 100, 50], [480, 480, 52], [720, 100, 50], [960, 240, 52]])
  })
  it("eigener Versatz in Schleife: Der Teil davor zeigt, was im zweiten Durchlauf dazu klingt", async () => {
    const fremd: Note[] = [[1920, 100, 50, 80], [2820, 200, 51, 80], [2880, 100, 52, 80], [3800, 400, 53, 80]]
    const eigen = (length: number) => ({ parts: [{ id: "a0", pattern_id: "p", tick_start: 1920, length, offset: 960, mute: false }] })
    await neu(lied([], null, { ...andere([{ length: 7680 }], fremd, 7680), own: eigen(1920) }))
    // Songstelle 1920 ist hier Tick 960, Songstelle 2880 Tick 0 im zweiten Durchlauf
    const vorn = () => zu().filter((n) => n[0] < 1920).map((n) => [n[0], n[1], n[2]]).sort((x, y) => x[0] - y[0] || x[2] - y[2])
    expect(vorn()).toEqual([[0, 140, 51], [0, 100, 52], [920, 40, 53], [960, 100, 50], [1860, 200, 51]])
    await neu(lied([], null, { ...andere([{ length: 7680 }], fremd, 7680), own: eigen(960) }))
    expect(vorn()).toEqual([[960, 100, 50], [1860, 200, 51]])
  })
  it("transponiert wie zu hören, ohne stumme Blöcke, Schlagzeug nur hinter Schlagzeug", async () => {
    await neu(lied([], null, { ...andere([{}], [[0, 100, 50, 80]], BAR, { transpose: 12 }), own: { transpose: 2 } }))
    expect(zu()[0][2]).toBe(60)
    await neu(lied([], null, andere([{ mute: true }], [[0, 100, 50, 80]])))
    expect(zu()).toEqual([])
    await neu(lied([], null, andere([{}], [[0, 100, 50, 80]], BAR, {}, true)))
    expect(zu()).toEqual([])
  })
  it("ein winziges Pattern in langer Schleife hört an der Grenze auf", async () => {
    const viele = Array.from({ length: 40 }, (_, i): Note => [0, 1, i, 80])
    await neu(lied([], null, andere([{}], viele, 1)))
    expect(zu().length).toBe(MAX_GHOSTS)
  })
})
