// E4, Rechenteil: Beatcomputer und Pianorolle bearbeiten dasselbe Pattern. Beim Wechsel darf nichts verloren gehen.
import { expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { MidiEvent, Note, NoteExtra, Pattern, Song } from "../types"
import { cellNotes, clearStep, fill, setExtra, setGrid, setRow, setStep, stepOf, variation } from "./beat"
import { moveNotes, resizeNotes } from "./noteEdits"
import { withNotes, type NoteEdit } from "./noteList"
import { humanizeNotes, quantizeNotes } from "./quantize"

const EVENTS: MidiEvent[] = [[0, "cc", 7, 100], [333, "bend", 9000], [480, "cc", 64, 127], [1919, "pressure", 5], [0, "program", 3]]
const NOTES: Note[] = [
  [0, 100, 36, 110], [473, 77, 38, 90, { p: 0.5, r: 3, s: -4 }], [487, 20, 38, 30], [251, 60, 42, 80, { p: 0.25 }],
  [1190, 33, 42, 70, { r: 8 }], [1913, 400, 46, 60, { s: 12 }], [700, 10, 61, 1], [2100, 50, 36, 99, { p: 0 }],
]
const start = (): Song => ({
  patterns: { p1: { name: "Beat", kind: "drums", length: 1920, grid: { steps: 16, swing: 0.3 }, notes: NOTES, events: EVENTS } },
  tracks: [], sections: [], chords: [], tempo_map: [], signature_map: [],
} as unknown as Song)

/** Ein Lied, das wie im Studio Schritt für Schritt geändert wird */
function werkbank() {
  let song = start()
  return {
    get p(): Pattern { return song.patterns.p1 },
    noten(edit: (p: Pattern) => NoteEdit) { song = withNotes(song, "p1", edit(song.patterns.p1).notes) },
    muster(edit: (p: Pattern) => Pattern) { song = { ...song, patterns: { ...song.patterns, p1: edit(song.patterns.p1) } } },
  }
}
const zusaetze = (notes: readonly Note[]) => notes.map((n): NoteExtra | undefined => n[4])

it("Zusätze, krumme Noten und Regler überstehen Beatcomputer und danach Pianorolle", () => {
  const w = werkbank()
  // Beatcomputer: Feld setzen, Anschlag ändern, Zusatz setzen, Zeilen und Raster verstellen
  w.noten((p) => setStep(p, 12, 38, 120))
  w.noten((p) => setStep(p, 2, 42, 64))
  w.noten((p) => setExtra(p, new Set(cellNotes(p, 0, 36)), { p: 0.75 }))
  w.muster((p) => setRow(p, 42, { swing: 0, mute: true }))
  w.muster((p) => setGrid(p, { steps: 12 }))
  w.muster((p) => setGrid(p, { steps: 16 }))
  const beat: Note[] = [[0, 100, 36, 110, { p: 0.75 }], NOTES[1], NOTES[2], [251, 60, 42, 64, { p: 0.25 }], ...NOTES.slice(4), [1440, 120, 38, 120]]
  expect(w.p.notes).toEqual(beat)
  // Unberührte Noten sind sogar dieselben Objekte, auch neben dem Raster, ohne Zeile und hinter dem Ende
  for (const i of [1, 2, 4, 5, 6, 7]) expect(w.p.notes[i]).toBe(NOTES[i])

  // Pianorolle: verschieben, verlängern, quantisieren, vermenschlichen
  const alle = (p: Pattern) => new Set(p.notes.filter((n) => n[0] < p.length))
  w.noten((p) => moveNotes(p, new Set([p.notes[1]]), { ticks: 5, pitch: 1 }))
  w.noten((p) => resizeNotes(p, new Set([p.notes[3]]), 40, "end"))
  w.noten((p) => quantizeNotes(p, alle(p), { step: 120, origin: 0, strength: 0.5 }))
  w.noten((p) => humanizeNotes(p, alle(p), { ticks: 6, velocity: 5, length: 5, seed: 4 }))
  expect(w.p.notes).toHaveLength(beat.length)
  expect(zusaetze(w.p.notes)).toEqual(zusaetze(beat))
  expect(w.p.notes.map((n) => n[2])).toEqual(beat.map((n, i) => (i === 1 ? 39 : n[2])))
  expect(w.p.notes[7]).toBe(NOTES[7])

  // Zurück im Beatcomputer: Jede Note im Pattern steht in genau einem Feld
  const felder = Array.from({ length: 16 }, (_, s) => [...new Set(w.p.notes.map((n) => n[2]))].flatMap((pitch) => cellNotes(w.p, s, pitch))).flat()
  expect(felder).toHaveLength(beat.length - 1)
  expect(new Set(felder)).toEqual(alle(w.p))
  expect(w.p.events).toBe(EVENTS)
  expect(w.p.grid).toEqual({ steps: 16, swing: 0.3, rows: { 42: { swing: 0, mute: true } } })
})

it("300 zufällige Handgriffe im Wechsel: Nur Löschen löscht, Zusätze ändert nur, wer sie ändern soll", () => {
  const random = seededRandom(17)
  const wurf = (n: number) => Math.floor(random() * n)
  const w = werkbank()
  const getan = new Set<number>()
  for (let i = 0; i < 300; i++) {
    const vorher = w.p
    const eine = new Set([vorher.notes[wurf(vorher.notes.length)]])
    const [note] = eine
    const [step, pitch] = [wurf(16), [36, 38, 42, 46][wurf(4)]]
    const art = wurf(8)
    const leer = cellNotes(vorher, step, pitch).length === 0
    getan.add(art)
    if (art === 0) w.noten((p) => setStep(p, step, pitch, 1 + wurf(127)))
    if (art === 1) w.noten((p) => clearStep(p, stepOf(p, note[0]), note[2]))
    if (art === 2) w.muster((p) => setRow(p, pitch, { solo: wurf(2) === 1, swing: random() }))
    if (art === 3) w.muster((p) => setGrid(p, { steps: [8, 12, 16, 24, 64][wurf(5)] }))
    if (art === 4) w.noten((p) => moveNotes(p, eine, { ticks: wurf(300) - 150, pitch: 0 }))
    if (art === 5) w.noten((p) => resizeNotes(p, eine, wurf(100) - 50, "end"))
    if (art === 6) w.noten((p) => quantizeNotes(p, eine, { step: 120, origin: 0, triplet: wurf(2) === 1, strength: random() }))
    if (art === 7) w.noten((p) => humanizeNotes(p, eine, { ticks: 9, velocity: 9, length: 9, seed: i }))
    expect(w.p.events).toBe(EVENTS)
    if (art === 1) {
      const weg = new Set(cellNotes(vorher, stepOf(vorher, note[0]), note[2]))
      expect(w.p.notes).toEqual(vorher.notes.filter((n) => !weg.has(n)))
      continue
    }
    const neu = art === 0 && step < vorher.grid.steps && leer ? 1 : 0
    expect(w.p.notes).toHaveLength(vorher.notes.length + neu)
    expect(zusaetze(w.p.notes).slice(0, vorher.notes.length)).toEqual(zusaetze(vorher.notes))
  }
  expect(getan.size).toBe(8)
})

it("Variante und Füller lassen Regler, Zeilen und fremde Töne in Ruhe", () => {
  for (const edit of [(p: Pattern) => variation(p, 9, 1), (p: Pattern) => fill(p, 9)]) {
    const w = werkbank()
    w.muster((p) => setRow(p, 38, { solo: true }))
    const { grid } = w.p
    w.noten(edit)
    expect(w.p.notes).not.toEqual(NOTES)
    expect(w.p.events).toBe(EVENTS)
    expect(w.p.grid).toBe(grid)
    expect(w.p.notes).toEqual(expect.arrayContaining([NOTES[0], NOTES[7]]))
    // Der Ton 61 gehört zu keiner Trommel, die beide kennen: höchstens sein Anschlag schwankt
    expect(w.p.notes.filter((n) => n[2] === 61).map((n) => n.slice(0, 3))).toEqual([[700, 10, 61]])
  }
})
