// Schritt-Eingabe: jede Eingabe ein Schritt im Verlauf, gültige Schreibstelle nach Rückgängig, Blockwechsel und Kürzen.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { Song } from "../../../types"
import { clearNotice, useEditNotice } from "../../blockActions"
import { useStudio } from "../../store"
import { chosenNotes, clearNotes } from "../noteSelection"
import { enterBack, enterChord, enterNotes, enterRest, enterTie, followStep, pickStep, placeStep, pressKey, setCollect, startStep, stopStep, useStep } from "./stepStore"

const BAR = 1920
const muster = (notes: number[][] = [], length = BAR) => ({ name: "M", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] })
const spur = (id: string, pattern_id: string, frozen = false) => ({
  id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, ...(frozen ? { frozen } : {}),
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
  parts: [{ id: `b-${id}`, pattern_id, tick_start: 0, length: BAR, offset: 0, mute: false }],
})
const lied = (id: string) => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster(), q: muster([[0, 100, 50, 80]]), eis: muster() }, tracks: [spur("a", "p"), spur("b", "q"), spur("c", "eis", true)],
}) as unknown as Song

const s = () => useStudio.getState()
const noten = (id = "p") => s().song!.patterns[id].notes
const schritte = () => s().past.map((x) => x.label)
const stelle = () => useStep.getState().cursor.tick
const hinweis = () => useEditNotice.getState().hint
const kuerzen = (length: number) => s().change("length", (x) => ({ ...x, patterns: { ...x.patterns, p: { ...x.patterns.p, length } } }))

let nr = 0
beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied(`s${++nr}`))
  clearNotes()
  clearNotice()
  setCollect(false)
  pickStep({ value: "1/8", kind: "straight", velocity: 90 })
  startStep("p", 0)
})

describe("Eingeben", () => {
  it("Ton, Pause, Bindebogen und Zurück sind je ein Schritt, Rückgängig und Wiederholen nehmen die Schreibstelle mit", () => {
    const vorher = noten()
    expect([enterNotes([60]), enterRest(), enterNotes([64, 67]), enterTie(), enterBack()]).toEqual(Array(5).fill(true))
    expect(schritte()).toEqual(["note_step", "note_rest", "note_step", "note_tie", "note_step_back"])
    expect(noten()).toEqual([[0, 240, 60, 90], [480, 240, 64, 90], [480, 240, 67, 90]])
    const zurueck = [stelle()]
    for (let i = 0; i < 5; i++) { s().undo(); zurueck.push(stelle()) }
    expect(zurueck).toEqual([720, 960, 720, 480, 240, 0])
    expect(noten()).toBe(vorher)
    const vor = []
    for (let i = 0; i < 5; i++) { s().redo(); vor.push(stelle()) }
    expect(vor).toEqual([240, 480, 720, 960, 720])
  })
  it("nach Rückgängig geht es an der alten Stelle weiter, auch der Bindebogen trifft die richtige Note", () => {
    enterNotes([60]); enterNotes([62])
    s().undo()
    expect(enterTie()).toBe(true)
    expect(noten()).toEqual([[0, 480, 60, 90]])
    expect([...chosenNotes()]).toEqual([noten()[0]])
  })
  it("derselbe Ton noch einmal an derselben Stelle ist ebenfalls ein Schritt", () => {
    enterNotes([60]); placeStep(0); enterNotes([60])
    expect([schritte().length, noten().length, stelle()]).toEqual([2, 1, 240])
    s().undo()
    expect(stelle()).toBe(0)
  })
  it("Schrittlänge mit Triole und punktiert, dazu der Anschlag", () => {
    pickStep({ value: "1/8", kind: "triplet" }); enterNotes([60])
    pickStep({ value: "1/4", kind: "dotted", velocity: 40 }); enterNotes([62])
    expect(noten()).toEqual([[0, 160, 60, 90], [160, 720, 62, 40]])
  })
  it("ausgeschaltet geschieht nichts", () => {
    stopStep()
    expect([enterNotes([60]), enterRest(), enterTie(), enterBack(), enterChord()]).toEqual(Array(5).fill(false))
    pressKey(60)
    expect([schritte(), hinweis()]).toEqual([[], null])
  })
})

describe("Hinweise", () => {
  it("volles Pattern: nichts ändert sich, der Hinweis steht da und geht mit einer neuen Stelle", () => {
    pickStep({ value: "1/1" }); enterNotes([60])
    expect([stelle(), hinweis()]).toEqual([BAR, null])
    for (const eingabe of [() => enterNotes([62]), enterRest, enterTie]) {
      clearNotice()
      expect([eingabe(), hinweis(), schritte().length]).toEqual([false, "step_full", 1])
    }
    placeStep(480)
    expect([stelle(), hinweis()]).toEqual([480, null])
  })
  it("Bindebogen nach einer Pause, Zurück ohne Eingabe, leerer Akkord", () => {
    expect([enterBack(), hinweis()]).toEqual([false, "step_back"])
    enterRest()
    expect([enterTie(), hinweis()]).toEqual([false, "step_tie"])
    expect([enterChord(), hinweis()]).toEqual([false, "step_chord"])
  })
  it("eingefrorene Spur: Noten und Schreibstelle bleiben", () => {
    startStep("eis", 240)
    expect([enterNotes([60]), stelle(), noten("eis").length, hinweis()]).toEqual([false, 240, 0, "frozen"])
  })
})

describe("Schreibstelle", () => {
  it("jeder Block behält seine Stelle, ein neuer beginnt bei der angegebenen", () => {
    enterNotes([60])
    followStep("q", 960)
    expect([useStep.getState().on, stelle()]).toEqual([true, 960])
    enterNotes([70])
    expect(noten("q")).toEqual([[0, 100, 50, 80], [960, 240, 70, 90]])
    expect(noten().length).toBe(1)
    followStep("p", 1500)
    expect(stelle()).toBe(240)
  })
  it("Rückgängig in einem anderen Block lässt die Stelle hier stehen", () => {
    enterNotes([60])
    followStep("q", 480)
    s().undo()
    expect([stelle(), noten().length]).toEqual([480, 0])
  })
  it("ein gekürztes Pattern zieht sie herein, ein anderer Song schaltet aus", async () => {
    placeStep(1440)
    kuerzen(960)
    expect(stelle()).toBe(960)
    expect([enterNotes([60]), hinweis()]).toEqual([false, "step_full"])
    useStudio.setState({ status: "saved" })
    await s().adopt("p1", lied("neu"))
    expect([useStep.getState().on, stelle()]).toEqual([false, 0])
  })
  it("fremde Änderungen an den Noten: Zurück lässt sie in Ruhe", () => {
    enterNotes([60])
    s().change("x", (x) => ({ ...x, patterns: { ...x.patterns, p: { ...x.patterns.p, notes: [[0, 240, 61, 90]] } } }))
    expect(stelle()).toBe(240)
    expect(enterBack()).toBe(true)
    expect([noten(), stelle()]).toEqual([[[0, 240, 61, 90]], 0])
  })
  it("ungültige Stellen werden begrenzt", () => {
    placeStep(99_999)
    expect(stelle()).toBe(BAR)
    placeStep(-5)
    expect(stelle()).toBe(0)
  })
})

describe("Akkord sammeln", () => {
  it("Tasten sammeln, noch einmal nimmt heraus, ein Schritt setzt alle", () => {
    setCollect(true)
    for (const p of [67, 60, 62, 64, 62]) pressKey(p)
    expect([useStep.getState().chord, schritte()]).toEqual([[60, 64, 67], []])
    expect(enterChord()).toBe(true)
    expect(noten()).toEqual([[0, 240, 60, 90], [0, 240, 64, 90], [0, 240, 67, 90]])
    expect([useStep.getState().chord, schritte(), stelle()]).toEqual([[], ["note_step"], 240])
  })
  it("passt der Akkord nicht mehr hinein, bleibt er gesammelt", () => {
    setCollect(true); placeStep(BAR); pressKey(60)
    expect([enterChord(), useStep.getState().chord, hinweis()]).toEqual([false, [60], "step_full"])
  })
  it("ohne Sammeln setzt die Taste sofort", () => {
    pressKey(60)
    expect([noten().length, stelle()]).toEqual([1, 240])
  })
})
