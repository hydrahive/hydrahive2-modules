import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../../api", () => ({ tonstudioApi: { saveSong: vi.fn(async (_p: string, s: object) => s) } }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
const uhr = vi.hoisted(() => ({ tick: 0 }))
vi.mock("../player", async (original) => ({ ...(await original<object>()), position: () => uhr.tick }))

import type { SongEvent } from "../../edit/eventFields"
import { NO_FILTER } from "../../edit/eventFilter"
import { orderedEvents } from "../../edit/eventList"
import type { MidiEvent, Note, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { change } from "../piano/noteActions"
import { chooseNotes, useNoteSelection } from "../piano/noteSelection"
import { buildRoll } from "../piano/roll"
import { useStudio } from "../store"
import { barStretches } from "../timeline/grid"
import { listKey, nextCell, rowsAt } from "./listNav"
import { addHere, chooseEvents, chosenEvents, editCells, removeEvents, useEventChoice, useEventList } from "./listStore"
import { cellText, editText, parseCell, parsePitch, parseTick, tickText, type ListLook } from "./listText"

const NOTEN: Note[] = [[0, 120, 60, 100], [480, 120, 64, 90, { p: 0.5 }]], REGLER: MidiEvent[] = [[0, "cc", 7, 80], [240, "bend", 8192]]
const lied = (more = {}) => ({
  id: "s", version: 1, title: "", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], master: {},
  patterns: { p: { name: "", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: NOTEN, events: REGLER } },
  tracks: [{ id: "t", kind: "midi", name: "", instrument: { soundfont: "builtin", drums: false }, parts: [{ id: "b", pattern_id: "p", tick_start: 1920, length: 1920, offset: 0, mute: false }], ...more }],
}) as unknown as Song
const st = () => useStudio.getState(), p = () => st().song!.patterns.p
const roll = () => { const s = st().song!, t = s.tracks[0]; return buildRoll(s, t as never, (t as never as { parts: never[] }).parts[0]) }
const auf = (more = {}) => { useStudio.setState({ projectId: "p", song: lied(more), status: "saved", past: [], future: [] }); chooseEvents("p", []); useEventList.setState({ filter: NO_FILTER, only: null, adding: "note" }); useEditNotice.setState({ error: null, hint: null }); uhr.tick = 1920 }
beforeEach(() => auf())

describe("Tasten", () => {
  const frei = { ctrl: false, shift: false }, taste = (code: string, held = frei, row = 5, col = 3) => listKey(code, held, { row, col }, 10, 4)
  it("wandern, am Rand halten, wählen", () => {
    expect([taste("ArrowDown"), taste("PageDown"), taste("ArrowUp", frei, 0)]).toEqual([6, 9, 0].map((row) => ({ do: "go", to: { row, col: 3 }, choose: "one" })))
    expect([taste("ArrowRight", frei, 5, 7), taste("Home"), taste("End")]).toEqual([7, 0, 7].map((col) => ({ do: "go", to: { row: 5, col }, choose: "keep" })))
    expect([taste("ArrowDown", { ctrl: false, shift: true }), taste("End", { ctrl: true, shift: true }), taste("ArrowUp", { ctrl: true, shift: false })]).toMatchObject([{ choose: "range" }, { to: { row: 9 }, choose: "range" }, { to: { row: 4 }, choose: "keep" }])
  })
  it("ändern, löschen, alles; Leertaste und Fremdes bleiben frei", () => {
    const strg = { ctrl: true, shift: false }
    expect(["F2", "Enter", "Delete", "Backspace", "Escape"].map((c) => (taste(c) as { do: string }).do)).toEqual(["edit", "edit", "delete", "delete", "single"])
    expect([taste("KeyA", strg), taste("Space", strg), taste("KeyA"), taste("Space"), taste("KeyZ", strg), taste("Tab")]).toEqual([{ do: "all" }, { do: "toggle" }, null, null, null, null])
  })
  it("Tab überspringt, was es nicht gibt, und geht in die nächste Zeile", () => {
    const list: SongEvent[] = [REGLER[0], REGLER[1], NOTEN[0]]
    expect([nextCell(list, { row: 0, col: 0 }, 1), nextCell(list, { row: 0, col: 3 }, 1), nextCell(list, { row: 1, col: 0 }, 1), nextCell(list, { row: 2, col: 7 }, 1), nextCell(list, { row: 1, col: 0 }, -1), nextCell(list, { row: 0, col: 0 }, -1)])
      .toEqual([{ row: 0, col: 2 }, { row: 1, col: 0 }, { row: 1, col: 3 }, null, { row: 0, col: 3 }, null])
  })
  it("laufende Zeilen: alle mit demselben Anfang", () => {
    const list = orderedEvents(p()); expect([rowsAt(list, 0), rowsAt(list, 479), rowsAt(list, 5000), rowsAt(list, -1), rowsAt([], 5)]).toEqual([{ first: 0, last: 1 }, { first: 2, last: 2 }, { first: 3, last: 3 }, null, null])
  })
})

describe("Texte", () => {
  const look: ListLook = { bars: barStretches([{ tick: 0, num: 4, den: 4 }, { tick: 3840, num: 6, den: 8 }]), drums: false, builtin: true, language: "de", controller: (n) => (n === 7 ? "Lautstärke" : "Regler"), kind: (k) => k }
  it("Songstellen hin und zurück, auch nach einem Taktwechsel und vor dem Song", () => {
    for (const tick of [0, 479, 480, 1919, 1920, 3839, 3840, 4080, 5281]) expect(parseTick(look.bars, tickText(look.bars, tick))).toBe(tick)
    expect([tickText(look.bars, 4080), parseTick(look.bars, "2"), parseTick(look.bars, "1.5"), parseTick(look.bars, "x"), parseTick(look.bars, "1.1.480")]).toEqual(["3.2.000", 1920, null, null, null])
    const frueh = [{ ...look.bars[0], start: -960, end: Infinity, bar: 0 }]; expect(parseTick(frueh, tickText(frueh, 5))).toBe(5)
  })
  it("Töne als Zahl, Name oder Schlagzeug-Klang", () => {
    expect(["60", "C4", "c#4", "Db4", "H3", "128", "", "Bassdrum"].map((x) => parsePitch(x, false, "de"))).toEqual([60, 60, 61, 61, 59, null, null, null])
    const drum = { ...look, drums: true }; for (const pitch of [36, 42, 81, 10]) expect(parsePitch(editText([0, 1, pitch, 1], "number", drum), true, "de")).toBe(pitch)
  })
  it("Zellen je Art, und jede Eingabe kommt so zurück, wie sie dasteht", () => {
    const zeile = (x: SongEvent) => (["tick", "number", "value", "length", "p", "r", "s"] as const).map((c) => cellText(x, c, look))
    expect(zeile([480, 120, 60, 100, { p: 0.25, s: -5 }])).toEqual(["1.2.000", "C4", "100", "0.0.120", "25 %", "1", "-5"].map((x) => x.replace("25 %", "25 %")))
    expect([zeile([0, "cc", 7, 80]), zeile([0, "bend", 8292])]).toEqual([["1.1.000", "7 Lautstärke", "80", "", "", "", ""], ["1.1.000", "", "+100", "", "", "", ""]])
    const n: Note = [480, 700, 61, 9, { p: 0.333, r: 3, s: 12 }]; for (const [f, v] of [["tick", 480], ["length", 700], ["number", 61], ["value", 9], ["p", 0.333], ["r", 3], ["s", 12]] as const) expect(parseCell(n, f, editText(n, f, look), look)).toBeCloseTo(v, 9)
    expect([parseCell(n, "length", "240", look), parseCell(n, "length", "0.1.0", look), parseCell(n, "p", "50,5%", look), parseCell(REGLER[0], "number", "11 Ausdruck", look), parseCell(n, "value", "laut", look)]).toEqual([240, 480, 0.505, 11, null])
  })
})

describe("Auswahl und Befehle", () => {
  it("Noten: dieselbe Auswahl wie in der Pianorolle, in beide Richtungen; dort Gewähltes löst Regler", () => {
    chooseEvents("p", [NOTEN[1], REGLER[0]]); expect([[...useNoteSelection.getState().chosen], chosenEvents("p").size]).toEqual([[NOTEN[1]], 2])
    chooseNotes("p", [NOTEN[0]]); expect([...chosenEvents("p")]).toEqual([NOTEN[0]]); expect(useEventChoice.getState().chosen.size).toBe(0)
  })
  it("eine Eingabe für alle derselben Art, ein Schritt, Auswahl bleibt; Rückgängig bringt beides zurück", () => {
    chooseEvents("p", [...NOTEN, REGLER[0]]); editCells("p", chosenEvents("p"), NOTEN[0], "value", 33)
    expect([p().notes.map((n) => n[3]), p().events, st().past.map((x) => x.label), chosenEvents("p").size]).toEqual([[33, 33], REGLER, ["list_edit"], 3]); expect(p().events).toBe(REGLER)
    st().undo(); expect(chosenEvents("p")).toEqual(new Set([...NOTEN, REGLER[0]])); st().redo(); expect([...chosenEvents("p")].filter((x) => x[1] === 120).map((x) => x[3])).toEqual([33, 33])
  })
  it("eine neue Songstelle verschiebt alle, Löschen ist ein Schritt", () => {
    chooseEvents("p", [NOTEN[0], REGLER[1]]); editCells("p", chosenEvents("p"), NOTEN[0], "tick", 100); expect(orderedEvents(p()).map((x) => x[0])).toEqual([0, 100, 340, 480])
    removeEvents("p", chosenEvents("p")); expect([p().notes.length, p().events.length, st().past.length, chosenEvents("p").size]).toEqual([1, 1, 2, 0]); st().undo(); expect(chosenEvents("p").size).toBe(2)
  })
  it("hinzufügen an der Abspielstelle, gewählt, der Filter weicht; außerhalb und eingefroren nicht", () => {
    uhr.tick = 1920 + 700; useEventList.setState({ adding: "cc", filter: { ...NO_FILTER, kind: "note" } }); const neu = addHere(roll())
    expect([neu, [...chosenEvents("p")], useEventList.getState().filter]).toEqual([[700, "cc", 7, 100], [neu], NO_FILTER])
    uhr.tick = 0; expect([addHere(roll()), useEditNotice.getState().hint]).toEqual([null, "notes_place"])
    uhr.tick = 1920; useEventList.setState({ adding: "note" }); expect([addHere(roll()), p().notes.length, [...chosenEvents("p")]]).toEqual([NOTEN[0], 2, [NOTEN[0]]])          // dort beginnt schon ein C4
    auf({ frozen: true }); uhr.tick = 1920 + 50; expect(addHere(roll())).toBeNull(); expect([useEditNotice.getState().hint, p().notes.length]).toEqual(["frozen", 2])
  })
  it("Änderungen aus der Pianorolle lassen die gewählten Regler stehen", () => {
    chooseEvents("p", [REGLER[0]]); change("note_add", "p", (x) => ({ notes: [...x.notes, [900, 10, 50, 50]], chosen: new Set() })); expect(p().notes.length).toBe(3); expect([...useEventChoice.getState().chosen]).toEqual([REGLER[0]])
  })
})
