// Tasten der Schritt-Eingabe und ihr Vorrang vor den übrigen der Pianorolle.
import type { KeyboardEvent } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Song } from "../../types"
import { useStudio } from "../store"
import { setCollect, startStep, stopStep, useStep } from "./input/stepStore"
import { PianoController } from "./pianoController"
import { pianoKeys } from "./pianoKeys"
import { buildRoll } from "./roll"
import { openWindow, useToolWindow } from "./toolWindows"

const lied = {
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: { name: "M", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [], events: [] }, q: { name: "Q", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [], events: [] } },
  tracks: [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: 1920, offset: 0, mute: false }] }],
} as unknown as Song

class Knopf {}
vi.stubGlobal("Element", class {})
vi.stubGlobal("HTMLButtonElement", Knopf)
const s = () => useStudio.getState()
let c: PianoController
let gehoert: unknown[]
function taste(name: string, extra = {}): boolean {
  const e = { type: "keydown", key: name, target: null, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra }
  pianoKeys(e as unknown as KeyboardEvent, c)
  return e.preventDefault.mock.calls.length > 0
}
const toene = () => s().song!.patterns.p.notes.map((n) => n[2])
const stelle = () => useStep.getState().cursor.tick

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", structuredClone(lied))
  const track = s().song!.tracks[0] as MidiTrack
  c = new PianoController()
  gehoert = []
  c.sound = (p) => void gehoert.push(p)
  c.setRoll(buildRoll(s().song!, track, track.parts[0]))
  setCollect(false)
  useStep.setState({ last: 60, value: "1/8", kind: "straight" })
  startStep("p", 0)
})

describe("Schritt-Eingabe mit Tasten", () => {
  it("Buchstaben setzen den nächstgelegenen Ton, mit Umschalt einen Halbton höher; H und B sind derselbe", () => {
    for (const t of ["g", "h", "c", "B"]) expect(taste(t)).toBe(true)
    taste("F", { shiftKey: true })
    expect([toene(), gehoert]).toEqual([[55, 59, 60, 59, 54], [55, 59, 60, 59, 54]])
    taste("e", { repeat: true })
    expect(toene().length).toBe(5)
  })
  it("0 Pause, T Bindebogen, Rücktaste zurück, Pfeile bewegen die Schreibstelle", () => {
    taste("c"); taste("t"); taste("0")
    expect([s().song!.patterns.p.notes, stelle()]).toEqual([[[0, 480, 60, 100]], 720])
    taste("Backspace"); taste("Backspace")
    expect([s().song!.patterns.p.notes[0][1], stelle()]).toEqual([240, 240])
    taste("ArrowRight"); expect(stelle()).toBe(480)
    for (let i = 0; i < 3; i++) taste("ArrowLeft")
    expect(stelle()).toBe(0)
  })
  it("beim Sammeln setzt die Eingabetaste den Akkord, auf einem Knopf drückt sie den Knopf", () => {
    setCollect(true)
    for (const t of ["c", "e", "g"]) taste(t)
    expect([toene(), useStep.getState().chord]).toEqual([[], [60, 64, 67]])
    expect(taste("Enter", { target: new Knopf() })).toBe(false)
    expect(taste("Enter")).toBe(true)
    expect(toene()).toEqual([60, 64, 67])
  })
  it("ganz oben und unten bleibt der Ton im Umfang", () => {
    useStep.setState({ last: 127 }); taste("h"); taste("c")
    useStep.setState({ last: 0 }); taste("h")
    expect(toene().every((p) => p >= 0 && p <= 127)).toBe(true)
    expect(toene().length).toBe(3)
  })
  it("ausgeschaltet gelten die gewohnten Tasten, Esc schließt das Fenster", () => {
    openWindow("step"); taste("Escape")
    expect(useToolWindow.getState().open).toBeNull()
    stopStep()
    taste("b")
    expect([c.pen, toene()]).toEqual([true, []])
    taste("7"); expect(c.toolName).toBe("chord")
  })
  it("ein anderer Block beginnt neu, auch an derselben Stelle: Zurück greift nicht auf den vorigen", () => {
    taste("c"); startStep("q", 240)
    expect([stelle(), useStep.getState().cursor.entries.length]).toEqual([240, 0])
    taste("Backspace")
    expect([stelle(), toene()]).toEqual([240, [60]])
  })
})
