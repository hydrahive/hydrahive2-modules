// Maus-Werkzeuge der Pianorolle ohne Browser: Ziehen, Kopieren, Länge, Pinsel, Radierer, Schere, Kleber.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Note, Song } from "../../types"
import { useStudio } from "../store"
import { chooseAllNotes } from "./noteActions"
import { chooseNotes, chosenNotes } from "./noteSelection"
import { PianoController } from "./pianoController"
import { buildRoll } from "./roll"

const BAR = 1920
const A: Note = [0, 480, 60, 40], B: Note = [960, 480, 64, 90, { p: 0.5 }]
const lied = (notes: Note[]) => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: { name: "M", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, notes, events: [] } },
  tracks: [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
    parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false }] }],
}) as unknown as Song

const s = () => useStudio.getState()
const noten = () => s().song!.patterns.p.notes
const schritte = () => s().past.map((x) => x.label)
const frei = { ctrl: false, shift: false, alt: false }
let c: PianoController
let gehoert: number[]
const zeige = () => {
  const track = s().song!.tracks[0] as MidiTrack
  c.setRoll(buildRoll(s().song!, track, track.parts[0]))
}
const y = (pitch: number) => (127 - pitch + 0.5) * c.row - c.top
/** Stellen als [Tick, Tonhöhe] */
type Ort = [number, number]
const x = (tick: number) => tick * c.view.scale - c.view.scroll
const druck = (ort: Ort, taste = {}) => c.tool.down(x(ort[0]), y(ort[1]), { ...frei, ...taste })
const nach = (ort: Ort, taste = {}) => c.tool.move(x(ort[0]), y(ort[1]), { ...frei, ...taste })
const los = () => { c.tool.up(); zeige() }
const zug = (von: Ort, bis: Ort, taste = {}) => { druck(von, taste); nach(bis, taste); los() }
const klick = (ort: Ort, taste = {}) => { druck(ort, taste); los() }
async function neu(...notes: Note[]) {
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied(notes))
  gehoert = []
  c = new PianoController()
  c.sound = (pitches) => void gehoert.push(...[pitches].flat())
  c.setSnap("beat")
  c.view = { scale: 0.2, scroll: 0, width: 400 }
  c.height = 400
  zeige()
  c.view = { scale: 0.2, scroll: 0, width: 400 }
  c.top = 700
}

beforeEach(async () => {
  vi.useFakeTimers()
  await neu(A, B)
})

describe("Verschieben", () => {
  it("rastet ein, ein Schritt, Vorschau ohne Änderung am Song, unberührte Noten bleiben dieselben", () => {
    druck([200, 60]); nach([500, 62]); nach([650, 62])
    expect([noten()[0] === A, c.tool.preview!.shown, [...c.tool.preview!.hidden][0] === A]).toEqual([true, [[480, 480, 62, 40]], true])
    los()
    expect([noten(), noten()[1] === B, schritte(), [...chosenNotes()]]).toEqual([[[480, 480, 62, 40], B], true, ["note_move"], [[480, 480, 62, 40]]])
    s().undo()
    expect(noten()[0]).toBe(A)
  })
  it("die ganze Auswahl zieht mit und hält gemeinsam am Rand", () => {
    chooseAllNotes("p")
    zug([1100, 64], [100, 64])
    expect(noten()).toEqual([A, B])
    zug([1100, 64], [1650, 66])
    expect(noten()).toEqual([[480, 480, 62, 40], [1440, 480, 66, 90, { p: 0.5 }]])
  })
  it("Alt ohne Einrasten, senkrecht bleibt die Zeit auch neben dem Raster", async () => {
    zug([200, 60], [333, 60], { alt: true })
    expect(noten()[0]).toEqual([133, 480, 60, 40])
    zug([200, 60], [205, 63])
    expect(noten()[0]).toEqual([133, 480, 63, 40])
  })
  it("Strg kopiert, auch erst beim Ziehen gedrückt; die Kopie ist ausgewählt", () => {
    druck([200, 60]); nach([700, 60]); c.tool.hold({ ...frei, ctrl: true })
    expect(c.tool.preview!.hidden.size).toBe(0)
    los()
    expect([noten(), schritte(), [...chosenNotes()]]).toEqual([[A, B, [480, 480, 60, 40]], ["note_copy"], [[480, 480, 60, 40]]])
    zug([1100, 64], [1110, 67], { ctrl: true })
    expect(noten()[3]).toEqual([960, 480, 67, 90, { p: 0.5 }])
  })
  it("Vorhören nur beim Wechsel der Tonhöhe, am Rand des Tonumfangs still", async () => {
    druck([200, 60]); nach([300, 60]); nach([500, 61]); nach([700, 61]); nach([700, 62]); nach([700, 62])
    expect(gehoert).toEqual([60, 61, 62])
    c.tool.cancel()
    await neu([0, 480, 126, 90], [0, 480, 100, 90])
    c.top = 0
    chooseAllNotes("p")
    druck([200, 100]); nach([200, 101]); nach([200, 102]); nach([200, 103])
    expect(gehoert).toEqual([100, 101])
  })
  it("Esc bricht ab und stellt die Auswahl wieder her", () => {
    chooseNotes("p", [B])
    druck([200, 60]); nach([700, 65])
    expect(c.tool.cancel()).toBe(true)
    los()
    expect([noten(), [...chosenNotes()], schritte(), c.tool.preview]).toEqual([[A, B], [B], [], null])
  })
  it("zurück an den Anfang gezogen: kein Schritt", () => {
    druck([200, 60]); nach([700, 65]); nach([200, 60]); los()
    expect([noten()[0] === A, schritte()]).toEqual([true, []])
  })
})

describe("Länge", () => {
  it("Ende und Anfang ziehen, je ein Schritt", () => {
    zug([470, 60], [900, 62])
    expect(noten()[0]).toEqual([0, 960, 60, 40])
    zug([965, 64], [500, 64])
    expect([noten()[1], schritte()]).toEqual([[480, 960, 64, 90, { p: 0.5 }], ["note_resize", "note_resize"]])
  })
  it("wird nie leer: ein Rasterfeld bleibt, mit Alt ein Vierundsechzigstel", async () => {
    await neu([0, 960, 60, 40])
    zug([950, 60], [10, 60])
    expect(noten()[0]).toEqual([0, 480, 60, 40])
    zug([5, 60], [900, 60])
    expect(noten()[0]).toEqual([0, 480, 60, 40])
    zug([470, 60], [0, 60], { alt: true })
    expect(noten()[0]).toEqual([0, 30, 60, 40])
  })
  it("eine Note kürzer als das Raster wird beim Kürzen nicht länger", async () => {
    await neu([0, 120, 60, 40])
    zug([115, 60], [60, 60])
    expect(noten()[0]).toEqual([0, 120, 60, 40])
  })
  it("alle gewählten ändern sich um dasselbe Maß", () => {
    chooseAllNotes("p")
    zug([470, 60], [950, 60])
    expect(noten().map((n) => n[1])).toEqual([960, 960])
  })
})

describe("Werkzeuge", () => {
  it("setPen und getPen gelten weiter, Ausschalten führt zu „Auswählen“", () => {
    c.setPen(true)
    expect([c.getTool(), c.pen]).toEqual(["pen", true])
    c.setTool("brush")
    expect([c.getPen(), c.toolName]).toEqual([false, "brush"])
    c.setPen(false)
    expect(c.getTool()).toBe("select")
  })
  it("Pinsel: eine Tonfolge als ein Schritt, vorhandene Einsätze bleiben, Noten lassen sich weiter ziehen", async () => {
    c.setTool("brush")
    druck([500, 60]); nach([1700, 66])
    expect([c.tool.preview!.shown.length, noten().length]).toEqual([3, 2])
    los()
    expect([noten().slice(2), schritte(), chosenNotes().size]).toEqual([[480, 960, 1440].map((t) => [t, 480, 60, 100]), ["note_brush"], 3])
    klick([100, 70])
    expect(noten()[5]).toEqual([0, 480, 70, 100])
    zug([200, 70], [200, 72])
    expect(noten()[5]).toEqual([0, 480, 72, 100])
  })
  it("Radierer: alles auf dem Weg als ein Schritt, auch bei schneller Bewegung; die übrige Auswahl bleibt", async () => {
    const reihe = Array.from({ length: 16 }, (_, i): Note => [i * 120, 60, 60, 90])
    await neu(...reihe, B)
    chooseNotes("p", [B])
    c.setTool("erase")
    druck([20, 60]); nach([1000, 60])
    expect([c.tool.preview!.hidden.size, noten().length]).toEqual([9, 17])
    los()
    expect([noten().length, schritte(), [...chosenNotes()]]).toEqual([8, ["note_delete"], [B]])
    klick([500, 60]); c.tool.double(x(500), y(60)); zeige()
    expect([noten().length, schritte().length]).toEqual([8, 1])
    druck([1100, 60]); nach([1900, 60]); c.tool.cancel(); los()
    expect(noten().length).toBe(8)
  })
  it("Schere: an der Rasterstelle unter der Maus, mit Alt genau; eine gewählte Note steht für alle", async () => {
    await neu([0, 1920, 60, 40, { r: 2 }], [0, 1920, 64, 40])
    c.setTool("split")
    nach([900, 60])
    expect(c.tool.cut?.tick).toBe(960)
    klick([900, 60])
    expect(noten()).toEqual([[0, 960, 60, 40, { r: 2 }], [960, 960, 60, 40, { r: 2 }], [0, 1920, 64, 40]])
    klick([100, 60])
    expect(schritte()).toEqual(["note_split"])
    klick([100, 60], { alt: true })
    expect(noten()[1]).toEqual([100, 860, 60, 40, { r: 2 }])
    chooseAllNotes("p")
    klick([1400, 64])
    expect(noten().filter((n) => n[0] === 1440).map((n) => n[2])).toEqual([60, 64])
  })
  it("Kleber: mit der nächsten Note gleicher Tonhöhe oder die Auswahl", async () => {
    await neu([0, 240, 60, 40], [480, 240, 60, 90], [960, 240, 60, 90], [0, 240, 64, 1], [480, 240, 64, 2], [0, 240, 67, 3])
    c.setTool("glue")
    klick([100, 60])
    expect([noten()[0], noten().length, schritte()]).toEqual([[0, 720, 60, 40], 5, ["note_glue"]])
    klick([100, 67])
    expect(schritte().length).toBe(1)
    chooseAllNotes("p")
    klick([100, 64])
    expect(noten()).toEqual([[0, 1200, 60, 40], [0, 720, 64, 1], [0, 240, 67, 3]])
  })
  it("Schere und Kleber wirken nicht, wenn die Maus die Note verlässt; auf freier Fläche wählt der Rahmen", () => {
    c.setTool("glue")
    druck([200, 60]); nach([200, 70]); los()
    expect(schritte()).toEqual([])
    zug([1900, 68], [700, 62])
    expect([...chosenNotes()]).toEqual([B])
  })
  it("ein Doppelklick setzt nur mit Auswahl, Stift und Pinsel eine Note", () => {
    for (const name of ["erase", "split", "glue"] as const) { c.setTool(name); c.tool.double(x(500), y(70)) }
    expect(schritte()).toEqual([])
    c.setTool("select"); c.tool.double(x(500), y(70))
    expect(schritte()).toEqual(["note_add"])
  })
})
