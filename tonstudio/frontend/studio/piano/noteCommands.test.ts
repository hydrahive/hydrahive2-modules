// Befehle der Menüs: je ein Schritt im Verlauf, Auswahl danach, Lage des Blocks im Takt.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Note, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { useStudio } from "../store"
import { countDoubles, dropDoubles, grooveSources, humanize, placeOf, quantize, sameLength, takeGroove, transform, type QuantizeChoice } from "./noteCommands"
import { chooseNotes, chosenNotes, clearNotes } from "./noteSelection"
import { buildRoll } from "./roll"

const BAR = 1920
const muster = (notes: number[][], name = "M") => ({ name, kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, notes, events: [] })
const spur = (id: string, pattern_id: string) => ({
  id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
  parts: [{ id: `b-${id}`, pattern_id, tick_start: 0, length: BAR, offset: 0, mute: false }],
})
const lied = (id: string) => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster([[10, 200, 60, 90], [470, 200, 64, 80], [500, 300, 64, 70], [1900, 100, 67, 60]]), g: muster([[30, 100, 40, 50], [480, 100, 40, 110]], "Groove"), leer: muster([]) },
  tracks: [spur("a", "p"), spur("b", "g"), spur("c", "g"), spur("d", "leer")],
}) as unknown as Song

const s = () => useStudio.getState()
const noten = () => s().song!.patterns.p.notes
const starts = () => noten().map((n) => n[0])
const schritte = () => s().past.map((x) => x.label)
const hinweis = () => useEditNotice.getState().hint
/** Verändert den Block, ohne einen Schritt zu hinterlassen */
const block = (part: object, song: object = {}) => {
  const old = s().song!
  const [a, ...rest] = old.tracks as MidiTrack[]
  useStudio.setState({ song: { ...old, ...song, tracks: [{ ...a, parts: [{ ...a.parts[0], ...part }] }, ...rest] } })
}
const roll = () => {
  const track = s().song!.tracks[0] as MidiTrack
  return buildRoll(s().song!, track, track.parts[0])
}
const viertel: QuantizeChoice = { value: "1/4", kind: "straight", strength: 1, swing: 0, starts: true, ends: false }

let nr = 0
beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied(`s${++nr}`))
  clearNotes()
})

describe("Umformen", () => {
  it("jeder Befehl ist ein Schritt und gilt ohne Auswahl für alle, Rückgängig führt ganz zurück", () => {
    const vorher = noten()
    transform(roll(), "up")
    expect(noten().map((n) => n[2])).toEqual([61, 65, 65, 68])
    transform(roll(), "octave_down")
    expect(noten().map((n) => n[2])).toEqual([49, 53, 53, 56])
    transform(roll(), "down")
    transform(roll(), "octave_up")
    transform(roll(), "invert")
    expect(noten().map((n) => n[2])).toEqual([67, 63, 63, 60])
    transform(roll(), "mirror")
    transform(roll(), "legato")
    sameLength(roll(), "1/8")
    expect(noten().every((n) => n[1] === 240)).toBe(true)
    expect(schritte()).toEqual([...Array(4).fill("note_transpose"), "note_invert", "note_mirror", "note_legato", "note_lengths"])
    expect(chosenNotes().size).toBe(0)
    for (let i = 0; i < 8; i++) s().undo()
    expect(noten()).toBe(vorher)
  })

  it("mit Auswahl nur diese Noten. Sie bleibt nach dem Befehl, nach Rückgängig und nach Wiederholen richtig", () => {
    const [a, b, c, d] = noten()
    chooseNotes("p", [b, c])
    transform(roll(), "up")
    expect([noten()[0], noten()[3]]).toEqual([a, d])
    expect([...chosenNotes()]).toEqual([noten()[1], noten()[2]])
    s().undo()
    expect([...chosenNotes()]).toEqual([b, c])
    s().redo()
    expect([...chosenNotes()]).toEqual([noten()[1], noten()[2]])
    clearNotes()
    s().undo()
    expect(chosenNotes().size).toBe(0)
  })

  it("Längen wie die erste Note, im Akkord zählt der tiefste Ton", () => {
    sameLength(roll(), "first")
    expect(noten().map((n) => n[1])).toEqual([200, 200, 200, 200])
    s().change("x", (song) => ({ ...song, patterns: { ...song.patterns, p: { ...song.patterns.p, notes: [[0, 50, 72, 90], [0, 90, 48, 90], [480, 10, 50, 90]] } } }))
    sameLength(roll(), "first")
    expect(noten().map((n) => n[1])).toEqual([90, 90, 90])
  })

  it("ändert sich nichts, gibt es keinen Schritt, aber einen Hinweis", () => {
    dropDoubles(roll())
    expect([schritte(), hinweis()]).toEqual([[], "notes_same"])
    transform(roll(), "up")
    expect(hinweis()).toBeNull()
  })
})

describe("Quantisieren", () => {
  it("rastet ein, zählt Doppelte und entfernt sie erst auf Befehl", () => {
    expect(countDoubles(roll().pattern)).toBe(0)
    quantize(roll(), viertel)
    expect(starts()).toEqual([0, 480, 480, 1440])
    expect(countDoubles(roll().pattern)).toBe(1)
    dropDoubles(roll(), true)
    expect(noten().map((n) => [n[0], n[1]])).toEqual([[0, 200], [480, 300], [1440, 100]])
    expect(schritte()).toEqual(["note_quantize", "note_doubles"])
  })

  it("Stärke, Triolen, punktiert, Swing, nur das Ende", () => {
    const nach = (o: Partial<QuantizeChoice>) => {
      quantize(roll(), { ...viertel, ...o })
      const out = noten().map((n) => [n[0], n[1]])
      s().undo()
      return out
    }
    expect(nach({ strength: 0.5 })[0]).toEqual([5, 200])
    expect(nach({ value: "1/2", kind: "triplet" }).map((n) => n[0])).toEqual([0, 640, 640, 1280])
    expect(nach({ kind: "dotted" }).map((n) => n[0])).toEqual([0, 720, 720, 1440])
    expect(nach({ value: "1/8", swing: 1 }).map((n) => n[0])).toEqual([0, 480, 480, 1800])
    expect(nach({ starts: false, ends: true })[0]).toEqual([10, 470])
  })

  it("Block länger als das Pattern: Die letzte Note wird die Eins der nächsten Runde", () => {
    block({ length: 2 * BAR })
    quantize(roll(), viertel)
    expect(starts()).toEqual([0, 480, 480, 0])
  })

  it("das Raster liegt am Taktstrich, auch bei Versatz, Blockanfang neben dem Schlag und nach einem 7/8-Takt", () => {
    expect(placeOf(roll())).toEqual({ origin: 0, repeats: false })
    block({ tick_start: 2 * BAR + 100 })
    quantize(roll(), viertel)
    expect(starts()).toEqual([380, 380, 380, 1820])
    s().undo()
    block({ tick_start: 0, offset: 480 })
    expect(placeOf(roll())).toEqual({ origin: 1440, repeats: true })
    block({ tick_start: 1680, offset: 0 }, { signature_map: [{ tick: 0, num: 7, den: 8 }, { tick: 1680, num: 4, den: 4 }] })
    expect(placeOf(roll())).toEqual({ origin: 0, repeats: false })
    quantize(roll(), viertel)
    expect(starts()).toEqual([0, 480, 480, 1440])
  })
})

describe("Groove und Vermenschlichen", () => {
  it("Quellen: jedes andere Pattern mit Noten einmal", () => {
    expect(grooveSources(s().song!, "p")).toEqual([{ patternId: "g", track: "b", name: "Groove" }])
  })
  it("übernimmt Einsatz und Anschlag getrennt", () => {
    const viertelRaster = { value: "1/4", kind: "straight" } as const
    takeGroove(roll(), "g", viertelRaster, { timing: 1, velocity: 0 })
    expect(noten().slice(0, 3).map((n) => [n[0], n[3]])).toEqual([[30, 90], [480, 80], [480, 70]])
    s().undo()
    takeGroove(roll(), "g", viertelRaster, { timing: 0, velocity: 1 })
    expect(noten().slice(0, 3).map((n) => [n[0], n[3]])).toEqual([[10, 50], [470, 110], [500, 110]])
    expect(schritte()).toEqual(["note_groove"])
  })
  it("würfelt in den Grenzen, mit demselben Startwert gleich", () => {
    const vorher = noten()
    const weit = { ticks: 20, velocity: 10, length: 15 }
    humanize(roll(), weit, 7)
    const eins = noten() as Note[]
    eins.forEach((n, i) => {
      expect(Math.abs(n[0] - vorher[i][0])).toBeLessThanOrEqual(20)
      expect(Math.abs(n[1] - vorher[i][1])).toBeLessThanOrEqual(15)
      expect(Math.abs(n[3] - vorher[i][3])).toBeLessThanOrEqual(10)
    })
    expect(eins).not.toEqual(vorher)
    s().undo()
    humanize(roll(), weit, 7)
    expect(noten()).toEqual(eins)
    expect(schritte()).toEqual(["note_humanize"])
  })
  it("eingefrorene Spur: nichts geändert, der Hinweis nennt den Grund", () => {
    const old = s().song!
    useStudio.setState({ song: { ...old, tracks: old.tracks.map((t, i) => (i === 0 ? { ...t, frozen: true } : t)) } as Song })
    transform(roll(), "up")
    expect([schritte(), hinweis()]).toEqual([[], "frozen"])
  })
})
