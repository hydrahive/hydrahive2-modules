// Beatcomputer ohne Browser: Zeilen, Felder, Taktstriche, Schrittzahlen und Malen.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Note, Pattern, Song } from "../../types"
import { chooseNotes, chosenNotes } from "../piano/noteSelection"
import { buildRoll } from "../piano/roll"
import { useStudio } from "../store"
import { barStretches } from "../timeline/grid"
import { BeatStroke, setRowMute, setRowSolo, setRowSwing, setSteps, setSwing, toggleAccent, useBeatRows } from "./beatActions"
import { nextCell } from "./beatKeys"
import { BASIC_ROWS, fittingSteps, moreRows, quietRows, readCells, rowCells, rowsOf, stepMarks, stepsFor, stepValue } from "./beatModel"
import { FIRST_DRUM, LAST_DRUM, rowName } from "./drumNames"

const BAR = 1920
const muster = (notes: Note[] = [], o: Partial<Pattern> = {}): Pattern =>
  ({ name: "B", kind: "drums", length: BAR, grid: { steps: 16, swing: 0 }, notes, events: [], ...o })
const lied = (pattern: Pattern, drums = true) => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: pattern },
  tracks: [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums, drum_map: "gm" },
    parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false }] }],
}) as unknown as Song
const s = () => useStudio.getState()
const p = () => s().song!.patterns.p
const roll = (song = s().song!) => { const track = song.tracks[0] as MidiTrack; return buildRoll(song, track, track.parts[0]) }
const felder = (pitch: number) => p().notes.filter((n) => n[2] === pitch).map((n) => n[0] / 120).sort((a, b) => a - b)

beforeEach(async () => {
  vi.useFakeTimers()
  useBeatRows.setState({ rows: {} })
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied(muster([[0, 120, 36, 100], [490, 60, 38, 80], [470, 60, 38, 30], [BAR + 5, 9, 70, 90]])))
})

describe("Anzeige", () => {
  it("Zeilen: die vier Grundklänge oben, dann benutzte und hinzugefügte; andere Instrumente nach Tonhöhe", () => {
    expect(rowsOf(roll(), [])).toEqual([36, 38, 42, 46])
    expect(rowsOf(roll(), [56, 35])).toEqual([36, 38, 42, 46, 35, 56])
    expect(rowsOf(roll(lied(muster([[0, 9, 60, 9], [0, 9, 64, 9]]), false)), [])).toEqual([64, 60])
    expect(rowsOf(roll(lied(muster(), false)), [])).toEqual([60])
    expect([moreRows(BASIC_ROWS, true).length, moreRows([60], false).length]).toEqual([43, 127])
  })
  it("Namen nach GM in beiden Sprachen, sonst der Ton", () => {
    expect([36, 38, 42, 46, 49, 56, 81].map((x) => rowName(x, true, "de-DE"))).toEqual(["Bassdrum", "Snare", "Hi-Hat geschlossen", "Hi-Hat offen", "Crash-Becken", "Kuhglocke", "Triangel offen"])
    expect([rowName(42, true, "en"), rowName(36, false, "de"), rowName(90, true, "de")]).toEqual(["Closed hi-hat", "C2", "F#6"])
    expect([FIRST_DRUM, LAST_DRUM]).toEqual([35, 81])
  })
  it("Felder: der lauteste Anschlag, neben dem Raster gekennzeichnet", () => {
    const cells = rowCells(p())
    expect(readCells(cells.get(36)!, 16)[0]).toEqual({ velocity: 100, off: 0, chance: 100, roll: 1 })
    expect(readCells(cells.get(38)!, 16)[4]).toEqual({ velocity: 80, off: 1, chance: 100, roll: 1 })
    expect([cells.has(70), readCells("", 16).every((c) => c.velocity === 0)]).toEqual([false, true])
  })
  it("Felder: Wahrscheinlichkeit und Wirbel überstehen den Weg durch den Text", () => {
    const text = rowCells(muster([[0, 9, 42, 90, { p: 0.5, r: 3 }], [125, 9, 42, 127, { p: 0.999 }], [235, 9, 42, 5, { r: 8, s: 4 }], [360, 9, 42, 7, { p: 0 }]])).get(42)!
    expect(text.split(",").slice(0, 5)).toEqual(["90p50r3", "127>p99", "5<r8", "7p0", ""])
    expect(readCells(text, 16).slice(0, 4)).toEqual([
      { velocity: 90, off: 0, chance: 50, roll: 3 }, { velocity: 127, off: 1, chance: 99, roll: 1 }, { velocity: 5, off: -1, chance: 100, roll: 8 }, { velocity: 7, off: 0, chance: 0, roll: 1 },
    ])
  })
  it("Taktstriche und Schläge aus dem Song: 4/4, Triolen, 7/8, versetzter Block, riesiges Pattern", () => {
    const art = (pattern: Pattern, bars = barStretches([{ tick: 0, num: 4, den: 4 }])) => stepMarks(pattern, bars).map((m) => ({ bar: "T", beat: "s", "": "." })[m.kind]).join("")
    expect(art(muster())).toBe("T...s...s...s...")
    expect(art(muster([], { grid: { steps: 12, swing: 0 } }))).toBe("T..s..s..s..")
    const sieben = barStretches([{ tick: 0, num: 7, den: 8 }])
    expect(art(muster([], { length: 1680, grid: { steps: 14, swing: 0 } }), sieben)).toBe("T.s.s.s.s.s.s.")
    expect(stepMarks(muster([], { length: 3360, grid: { steps: 28, swing: 0 } }), sieben).map((m) => m.label).filter(Boolean)).toEqual(["1", ".2", ".3", ".4", ".5", ".6", ".7", "2", ".2", ".3", ".4", ".5", ".6", ".7"])
    const start = performance.now()
    expect(art(muster([], { length: 900_000_000 }))).toHaveLength(16)
    expect(performance.now() - start).toBeLessThan(100)
  })
  it("Schrittzahlen: Notenwerte, Triole und zurück, auch in 7/8", () => {
    expect([stepValue(BAR, 16), stepValue(BAR, 12), stepValue(BAR, 13)]).toEqual([{ kind: "straight", value: "1/16" }, { kind: "triplet", value: "1/8" }, null])
    expect(fittingSteps(BAR)).toEqual([8, 12, 16, 24, 32, 48, 64])
    expect(fittingSteps(1680)).toEqual([14, 21, 28, 42, 56])
    expect([stepsFor(BAR, 16, "triplet"), stepsFor(BAR, 12, "straight"), stepsFor(1680, 14, "triplet"), stepsFor(1680, 16, "straight")]).toEqual([12, 16, 21, 14])
    expect([stepsFor(BAR, 16, "straight"), stepsFor(BAR * 1000, 16, "straight")]).toEqual([16, null])
  })
})

describe("Malen", () => {
  it("setzt weiter, was leer ist, ein Strich ist ein Schritt; schnelle Bewegungen lassen keine Lücke", () => {
    const a = new BeatStroke("p", true)
    a.to({ step: 0, pitch: 42 }, [36, 38, 42])
    a.to({ step: 6, pitch: 42 }, [36, 38, 42])
    a.to({ step: 8, pitch: 36 }, [36, 38, 42])
    expect([felder(42), felder(36)]).toEqual([[0, 1, 2, 3, 4, 5, 6], [0, 8]])
    expect(s().past.map((x) => x.label)).toEqual(["beat_set"])
    new BeatStroke("p", true).to({ step: 9, pitch: 42 }, [42])
    expect(s().past).toHaveLength(2)
    s().undo(); s().undo()
    expect(felder(42)).toEqual([])
  })
  it("gesetzte Felder behalten Anschlag und Lage; Leeren nimmt alle Noten des Feldes, die Zeile bleibt", () => {
    const vorher = p().notes
    const a = new BeatStroke("p", true)
    a.to({ step: 3, pitch: 38 }, [38]); a.to({ step: 5, pitch: 38 }, [38])
    expect(p().notes.slice(0, 4)).toEqual(vorher)
    s().undo()
    new BeatStroke("p", false).to({ step: 4, pitch: 38 }, [38])
    expect([felder(38), useBeatRows.getState().rows["s1/p"], s().past[0].label]).toEqual([[], [38], "beat_clear"])
  })
  it("leert die Auswahl der Pianorolle, dort träfe Entf sonst die gemalten Noten", () => {
    chooseNotes("p", [p().notes[0]])
    new BeatStroke("p", true).to({ step: 9, pitch: 42 }, [42])
    expect(chosenNotes().size).toBe(0)
  })
  it("Schrittzahl und Swing lassen die Noten liegen; ohne Änderung kein Schritt", () => {
    const { notes } = p()
    setSteps("p", 12); setSteps("p", 12); setSwing("p", 0.3); setSwing("p", 0.5)
    expect([p().grid, p().notes === notes, s().past.map((x) => x.label)]).toEqual([{ steps: 12, swing: 0.5 }, true, ["beat_steps", "beat_swing"]])
  })
})

it("Akzent: 127 und zurück auf normal, je ein Schritt; Vorschläge im Feld gehen mit, leere Felder bleiben leer", () => {
  const laut = () => p().notes.filter((n) => n[2] === 38).map((n) => n[3])
  toggleAccent("p", { step: 4, pitch: 38 })
  expect(laut()).toEqual([127, 48])
  toggleAccent("p", { step: 4, pitch: 38 })
  expect(laut()).toEqual([100, 38])
  toggleAccent("p", { step: 7, pitch: 38 })
  expect([laut().length, s().past.map((x) => x.label)]).toEqual([2, ["beat_accent", "beat_accent"]])
})

it("Pfeiltasten: ein Feld weiter, am Rand Schluss, andere Tasten gehören anderen", () => {
  const von = (key: string, step: number, pitch: number) => { const n = nextCell(key, { step, pitch }, [36, 38, 42], 16); return n && [n.step, n.pitch] }
  expect(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].map((k) => von(k, 5, 38))).toEqual([[4, 38], [6, 38], [5, 36], [5, 42], [0, 38], [15, 38]])
  expect([von("ArrowLeft", 0, 36), von("ArrowUp", 0, 36), von("ArrowRight", 15, 42), von("ArrowDown", 15, 42)]).toEqual([[0, 36], [0, 36], [15, 42], [15, 42]])
  expect([von(" ", 5, 38), von("Enter", 5, 38), von("a", 5, 38)]).toEqual([null, null, null])
})

describe("Zeilen", () => {
  it("stumm, solo und eigener Swing: je ein Schritt, zurück bleibt nichts übrig", () => {
    const { grid } = p()
    setRowMute("p", 38, true); setRowSolo("p", 36, true); setRowSwing("p", 42, 0)
    expect(p().grid.rows).toEqual({ 38: { mute: true }, 36: { solo: true }, 42: { swing: 0 } })
    expect(s().past.map((x) => x.label)).toEqual(["beat_row_mute", "beat_row_solo", "beat_row_swing"])
    setRowMute("p", 38, false); setRowSolo("p", 36, false); setRowSwing("p", 42, null)
    expect(p().grid).toEqual(grid)
    setRowSwing("p", 42, null)
    expect(s().past).toHaveLength(6)
  })
  it("es schweigt, was stumm ist oder neben einem Solo steht, stumm geht vor", () => {
    const still = (rows: Pattern["grid"]["rows"]) => [36, 38, 42].filter(quietRows(muster([], { grid: { steps: 16, swing: 0, rows } })))
    expect([still(undefined), still({ 38: { mute: true } }), still({ 38: { solo: true } }), still({ 38: { mute: true, solo: true } })]).toEqual([[], [38], [36, 42], [36, 38, 42]])
  })
  it("eine leere Zeile mit Solo bleibt sichtbar, sonst wüsste niemand, warum alles schweigt", () => {
    setRowSolo("p", 56, true)
    expect(rowsOf(roll(), [])).toEqual([36, 38, 42, 46, 56])
  })
})
