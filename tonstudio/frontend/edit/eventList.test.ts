import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { MidiEvent, Note, NoteExtra, Pattern, Song } from "../types"
import { EVENT_FIELDS, fieldRange, kindOf, readField, writeField, type EventField, type SongEvent } from "./eventFields"
import { controllersIn, filterEvents, NO_FILTER, type EventFilter } from "./eventFilter"
import { addEvent, deleteEvents, editEvents, indexIn, orderedEvents, sameKind, setField, shiftEvents, withPattern } from "./eventList"
import { LIMITS, MAX_TICK } from "./limits"

const muster = (notes: Note[], events: MidiEvent[] = [], length = 1920): Pattern => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
function zufall(seed: number, anzahl = 60): Pattern {
  const r = seededRandom(seed), n = (bis: number) => Math.floor(r() * bis)
  const extra = (): NoteExtra => ({ ...(r() < 0.5 && { p: n(99) / 100 }), ...(r() < 0.5 && { r: 2 + n(7) }), s: 1 + n(50) })
  const notes = Array.from({ length: anzahl }, (): Note => (r() < 0.3 ? [n(1920), 1 + n(400), n(128), 1 + n(127), extra()] : [n(1920), 1 + n(400), n(128), 1 + n(127)]))
  const events = Array.from({ length: anzahl }, (): MidiEvent => {
    const art = n(4), tick = n(1920)
    return art === 0 ? [tick, "cc", n(128), n(128)] : art === 1 ? [tick, "bend", n(16384)] : [tick, art === 2 ? "program" : "pressure", n(128)]
  })
  return muster(notes, events)
}

describe("Ereignisse", () => {
  it("Reihenfolge: nach Zeit, Regler vor Noten, sonst wie im Pattern; Doppelte bleiben zwei", () => {
    const a: Note = [480, 10, 60, 100], b: Note = [480, 10, 60, 100], c: Note = [0, 10, 70, 1], vol: MidiEvent = [480, "cc", 7, 1], vol2: MidiEvent = [480, "cc", 7, 2]
    const p = muster([a, b, c], [vol, vol2]), list = orderedEvents(p)
    expect(list.map((x) => [vol, vol2, a, b, c].indexOf(x as never))).toEqual([4, 0, 1, 2, 3]); expect(orderedEvents(p)).toBe(list)
    expect([indexIn(list).get(a), indexIn(list).get(b)]).toEqual([3, 4])
    const weg = deleteEvents(p, new Set([b])); expect(weg.pattern.notes).toEqual([a, c]); expect(weg.pattern.notes[0]).toBe(a); expect(weg.pattern.events).toBe(p.events)
  })
  it("zufällige Patterns: ändern und zurück ergibt dasselbe, Unberührtes behält sein Objekt", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = zufall(seed), r = seededRandom(seed + 1000), alle = orderedEvents(p)
      const gewaehlt = new Set(alle.filter(() => r() < 0.3)), feld = EVENT_FIELDS[Math.floor(r() * EVENT_FIELDS.length)], alt = new Map([...gewaehlt].map((x) => [x, readField(x, feld)]))
      const neu = editEvents(p, gewaehlt, (x) => { const bereich = fieldRange(x, feld); return bereich ? writeField(x, feld, feld === "tick" ? Math.floor(r() * 1920) : bereich[0] + r() * Math.min(500, bereich[1] - bereich[0])) : x })
      for (const x of p.notes) if (!gewaehlt.has(x)) expect(neu.pattern.notes).toContain(x)
      const her = new Map([...neu.changed].map(([a, b]) => [b!, a])), zurueck = editEvents(neu.pattern, new Set(her.keys()), (x) => writeField(x, feld, alt.get(her.get(x)!)!))
      expect(zurueck.pattern).toEqual(p); expect(neu.pattern.notes.length + neu.pattern.events.length).toBe(alle.length)
    }
  })
  it("hält die Grenzen des Song-Formats ein, jede Art mit ihren Feldern", () => {
    const x: SongEvent[] = [[5, 10, 60, 100], [5, "cc", 7, 100], [5, "bend", 8192], [5, "program", 3], [5, "pressure", 9]]
    const felder = (e: SongEvent) => EVENT_FIELDS.filter((f) => readField(e, f) !== null)
    expect(x.map(felder)).toEqual([[...EVENT_FIELDS], ["tick", "number", "value"], ["tick", "value"], ["tick", "value"], ["tick", "value"]])
    expect(x.map((e) => [writeField(e, "value", -1e9), writeField(e, "value", 1e9)].map((y) => y.slice(kindOf(e) === "cc" || kindOf(e) === "note" ? 3 : 2)[0]))).toEqual([[1, 127], [0, 127], [0, 16383], [0, 127], [0, 127]])
    expect(readField(x[2], "value")).toBe(0); expect(writeField(x[2], "value", -100)).toEqual([5, "bend", 8092])
    const n = x[0] as Note
    expect([writeField(n, "length", 0)[1], writeField(n, "length", 1e12)[1], writeField(n, "number", 200)[2], writeField(n, "tick", -3)[0]]).toEqual([1, MAX_TICK - 5, 127, 0])
    for (const f of EVENT_FIELDS) { expect(writeField(n, f, NaN)).toBe(n); expect(writeField(n, f, readField(n, f)!)).toBe(n) }
  })
  it("Zusätze: Grundstellung fehlt, andere bleiben", () => {
    const n: Note = [0, 10, 60, 100], p = writeField(n, "p", 0.5), pr = writeField(p, "r", 3)
    expect([p, pr, writeField(pr, "p", 1), writeField(p, "p", 7)]).toEqual([[0, 10, 60, 100, { p: 0.5 }], [0, 10, 60, 100, { p: 0.5, r: 3 }], [0, 10, 60, 100, { r: 3 }], [0, 10, 60, 100]])
  })
  it("eine Eingabe für alle, Verschieben hält gemeinsam am Rand", () => {
    const p = muster([[100, 10, 60, 1], [1900, 10, 62, 2]], [[200, "cc", 7, 5]]), alle = new Set(orderedEvents(p))
    expect(setField(p, alle, "length", 33).pattern.notes).toEqual([[100, 33, 60, 1], [1900, 33, 62, 2]]); expect(setField(p, alle, "length", 33).pattern.events).toBe(p.events)
    expect([...sameKind(alle, p.notes[0])]).toEqual(p.notes)
    const weit = shiftEvents(p, alle, 500).pattern; expect([weit.notes.map((n) => n[0]), weit.events[0][0]]).toEqual([[119, 1919], 219])
    expect(shiftEvents(p, alle, -500).pattern.notes.map((n) => n[0])).toEqual([0, 1800]); expect(shiftEvents(p, new Set(), 5).pattern).toBe(p)
  })
  it("hinzufügen: nur im Pattern, kein zweiter Ton auf demselben, Grenze des Songs", () => {
    const p = muster([[0, 10, 60, 1]])
    expect(addEvent(p, [0, 99, 60, 99])).toEqual({ pattern: p, added: p.notes[0] }); expect(addEvent(p, [1920, "cc", 7, 1])).toBeNull(); expect(addEvent(p, [5, "cc", 7, 1])!.pattern.events).toEqual([[5, "cc", 7, 1]])
    const song = { patterns: { p }, tracks: [{ id: "t", kind: "midi", parts: [{ pattern_id: "p" }] }], sections: [], chords: [], tempo_map: [], signature_map: [], master: {} } as unknown as Song
    expect(withPattern(song, "p", p)).toBe(song); expect(withPattern(song, "x", muster([]))).toBe(song)
    expect(() => withPattern(song, "p", muster([], Array.from({ length: LIMITS.events + 1 }, (): MidiEvent => [0, "cc", 1, 1])))).toThrow()
  })
})

it("Filter: Art, einzelner Regler, Tonhöhe, Wert, nur Auswahl", () => {
  const p = muster([[0, 1, 40, 10], [1, 1, 60, 90]], [[0, "cc", 7, 10], [0, "cc", 11, 90], [2, "bend", 8000], [3, "program", 5], [4, "pressure", 50]]), alle = orderedEvents(p)
  const zahl = (f: Partial<EventFilter>, nur: Set<SongEvent> | null = null) => filterEvents(alle, { ...NO_FILTER, ...f }, nur).length
  expect(filterEvents(alle, NO_FILTER)).toBe(alle); expect(controllersIn(p)).toEqual([7, 11])
  expect([zahl({ kind: "note" }), zahl({ kind: "cc" }), zahl({ kind: "cc7" }), zahl({ kind: "bend" }), zahl({ kind: "program" }), zahl({ kind: "pressure" })]).toEqual([2, 2, 1, 1, 1, 1])
  expect([zahl({ pitchFrom: 41 }), zahl({ pitchFrom: 40, pitchTo: 40 }), zahl({ valueFrom: 50 }), zahl({ valueTo: -1 }), zahl({ kind: "cc", valueTo: 50 }), zahl({}, new Set([p.notes[0]])), zahl({ kind: "cc" }, new Set([p.notes[0]]))]).toEqual([1, 1, 3, 1, 1, 1, 0])
  const f: EventField[] = ["p"]; expect(readField(p.events[0], f[0])).toBeNull()
})
