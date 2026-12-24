// „Aus dem Song füllen“ (T6): Der Platz klingt wie sein Abschnitt im Song. Verglichen wird, was die Wiedergabe ausschreibt,
// bei Reglern der Zustand des echten Klang-Kerns.
import { describe, expect, it } from "vitest"
import type { FlatEvent } from "../core/flatten"
import { Budget, placeTrack } from "../core/place"
import { seededRandom } from "../core/random"
import { isSong } from "../studio/songCheck"
import { useStudio } from "../studio/store"
import type { GridRow, MidiEvent, MidiTrack, Note, Part, Pattern, Section, SlotName, Song } from "../types"
import { EditError } from "./errors"
import { fillFromSong, fillSlots } from "./fillSlots"
import { LIMITS, SLOTS } from "./limits"
import { splitParts } from "./parts"
import { synthStates } from "./synthState.test.helper"

const T = 1920
const NOTEN: Note[] = Array.from({ length: 16 }, (_, i): Note => [i * 120, 100, 36 + (i % 5), 60 + i])
const pat = (length = T, notes = NOTEN, more: Partial<Pattern> = {}): Pattern => ({ name: "P", kind: "drums", length, grid: { steps: 16, swing: 0 }, notes, events: [], ...more })
const block = (id: string, pattern_id: string, tick_start: number, length = T, more: Partial<Part> = {}): Part => ({ id, pattern_id, tick_start, length, offset: 0, mute: false, ...more })
const spur = (id: string, parts: Part[], more: Partial<MidiTrack> = {}): MidiTrack => ({
  id, name: id, role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts, ...more,
})
const teil = (id: string, tick_start: number, tick_end: number): Section => ({ id, name: id, kind: "verse", tick_start, tick_end, lyrics_section: null })
const lied = (patterns: Song["patterns"], tracks: Song["tracks"], sections: Section[] = [], more: Partial<Song> = {}): Song => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections, patterns, tracks,
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "", ...more,
})
const midi = (s: Song, id = "t") => s.tracks.find((t) => t.id === id) as MidiTrack
const platz = (s: Song, slot: SlotName, id = "t") => s.patterns[midi(s, id).slots?.[slot] ?? ""]
const plaetze = (s: Song, id = "t") => Object.keys(midi(s, id).slots ?? {}).join("")
const hoeher = (by: number) => NOTEN.map(([t, d, p, v]): Note => [t, d, p + by, v])

/** Anschläge ab `from`. `runden`: der Platz als Block, der sich wiederholt */
const klang = (s: Song, parts: Part[], from: number, to: number, id = "t") =>
  placeTrack(s.patterns, { ...midi(s, id), parts }, new Budget()).notes.filter((n) => n.start >= from && n.start < to)
    .map((n) => [n.start - from, Math.min(n.end, to) - from, n.pitch, n.velocity, n.written].join(" ")).sort()
function klingtWieImSong(s: Song, slot: SlotName, from: number, to: number, id = "t"): void {
  const n = fillSlots(s), pattern_id = midi(n, id).slots![slot]!
  const wie = klang(s, midi(s, id).parts, from, to, id)
  expect(wie.length).toBeGreaterThan(0)
  expect(n.patterns[pattern_id].length).toBe(to - from)
  expect(klang(n, [block("x", pattern_id, 0, to - from)], 0, to - from, id)).toEqual(wie)
  // Auch der zweite Durchlauf der Schleife
  expect(klang(n, [block("x", pattern_id, 0, 2 * (to - from))], to - from, 2 * (to - from), id)).toEqual(wie)
  expect(isSong(n)).toBe(true)
}

describe("Zeilen", () => {
  const drei = () => lied({ a: pat(), b: pat(T, hoeher(5)) }, [spur("t", [block("b1", "a", 0), block("b2", "b", T), block("b3", "a", 2 * T)]), spur("u", [block("b4", "b", T)])],
    [teil("Zwei", T, 2 * T), teil("Eins", 0, T), teil("Drei", 2 * T, 3 * T)])
  it("je Abschnitt eine Zeile nach Anfang sortiert, Wiederholung zählt einmal, stille Spur bleibt leer", () => {
    const s = drei(), vorher = JSON.stringify(s), { song: n, rows, dropped } = fillFromSong(s)
    expect([midi(n).slots, midi(n, "u").slots, rows, dropped]).toEqual([{ A: "a", B: "b" }, { B: "b" }, 2, false])
    expect([JSON.stringify(s) === vorher, n.patterns === s.patterns, midi(n).parts === midi(s).parts, n.sections === s.sections]).toEqual([true, true, true, true])
    expect(fillSlots(n)).toBe(n)
  })
  it("spielt eine andere Spur etwas anderes, ist es keine Wiederholung", () => {
    const s = drei()
    midi(s, "u").parts.push(block("b5", "a", 2 * T))
    expect([plaetze(fillSlots(s)), plaetze(fillSlots(s), "u")]).toEqual(["ABC", "BC"])
  })
  it("mehr als acht verschiedene: die letzten fallen weg", () => {
    const viele = (n: number) => lied(Object.fromEntries(Array.from({ length: n }, (_, i) => [`m${i}`, pat(T, hoeher(i))])),
      [spur("t", Array.from({ length: n }, (_, i) => block(`b${i}`, `m${i}`, i * T)))], Array.from({ length: n }, (_, i) => teil(`${i}`, i * T, (i + 1) * T)))
    expect([8, 9].map((n) => { const f = fillFromSong(viele(n)); return [plaetze(f.song), f.rows, f.dropped] })).toEqual([["ABCDEFGH", 8, false], ["ABCDEFGH", 8, true]])
  })
  it("ohne Abschnitte je acht Takte, mit Taktwechsel, das letzte Stück endet mit dem Takt", () => {
    const lang = pat(20 * T, Array.from({ length: 80 }, (_, i): Note => [i * 480, 400, 40 + i, 90]))
    const s = lied({ a: lang }, [spur("t", [block("b1", "a", 0, 8 * T + 4 * 1440 + 100)])], [], { signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 4 * T, num: 3, den: 4 }] })
    // 4 Takte 4/4 und 4 Takte 3/4, dann acht Takte 3/4, dann der Rest
    const n = fillSlots(s), ende = 8 * T + 4 * 1440 + 100, erste = 4 * T + 4 * 1440
    expect(SLOTS.map((x) => platz(n, x)?.length)).toEqual([erste, Math.ceil((ende - erste) / 1440) * 1440, ...Array(6).fill(undefined)])
    klingtWieImSong(s, "A", 0, erste)
    klingtWieImSong(s, "B", erste, erste + platz(n, "B").length)
  })
  it("belegte Plätze bleiben; eingefrorene Spuren, Audiospuren und Stand-Blöcke kommen nicht mit", () => {
    const s = drei()
    midi(s).slots = { A: "b" }
    const stand = { ...pat(1, []), events: [[0, "cc", 7, 50]] as MidiEvent[] }
    const n = fillSlots({ ...s, patterns: { ...s.patterns, state1: stand }, tracks: [...s.tracks, spur("f", [block("b9", "a", 0)], { frozen: true }),
      spur("st", [block("state1", "state1", 0, 1)]), { ...spur("x", []), kind: "audio", clips: [] } as unknown as Song["tracks"][number]] })
    expect([midi(n).slots, ...["f", "st", "x"].map((id) => midi(n, id).slots)]).toEqual([{ A: "b", B: "b" }, undefined, undefined, undefined])
  })
  it("nichts zu tun: dasselbe Song-Objekt", () => {
    const stumm = lied({ a: pat() }, [spur("t", [block("b1", "a", 0, T, { mute: true })])], [teil("Eins", 0, T)])
    for (const s of [lied({}, []), stumm, { ...stumm, sections: [] }]) expect(fillFromSong(s)).toEqual({ song: s, rows: 0, dropped: false })
    expect(fillSlots(stumm)).toBe(stumm)
  })
  it("ein Schritt im Verlauf, Rückgängig bringt den Song von vorher zurück", () => {
    const s = drei()
    useStudio.setState({ song: s, past: [], future: [] })
    useStudio.getState().change("test", fillSlots)
    expect([plaetze(useStudio.getState().song!), useStudio.getState().past.length]).toEqual(["AB", 1])
    useStudio.getState().change("test", fillSlots)
    expect(useStudio.getState().past).toHaveLength(1)
    useStudio.getState().undo()
    expect(useStudio.getState().song).toEqual(s)
  })
  it("zu viele Noten: EditError, der Song bleibt", () => {
    const s = lied({ a: pat(T, Array.from({ length: 1000 }, (_, i): Note => [i, 1, 60, 90])) }, [spur("t", [block("b1", "a", 0, 200 * T)])], [teil("Eins", 0, 101 * T)])
    let fehler: unknown
    try { fillSlots(s) } catch (e) { fehler = e }
    expect(fehler).toBeInstanceOf(EditError)
    expect(fehler).toMatchObject({ code: "notes", limit: LIMITS.notes })
    expect(() => fillSlots({ ...s, sections: [teil("Eins", 0, 200 * T)], tracks: Array.from({ length: 4 }, (_, i) => spur(`t${i}`, midi(s).parts)) })).toThrow(EditError)
  })
})

describe("klingt wie im Song", () => {
  const eins = [teil("Eins", T, 3 * T)]
  it.each<[string, Part[], Partial<Pattern>, Partial<MidiTrack>]>([
    ["Wiederholungen und Versatz im Block", [block("b1", "a", 300, 5 * T, { offset: 700 })], {}, {}],
    ["mehrere Blöcke, Lücke, stummer Block", [block("b3", "a", 2 * T + 480, 960), block("b1", "a", 0, T + 700, { offset: 50 }), block("b2", "a", T, T, { mute: true })], {}, {}],
    ["Transponieren, Anschlag- und Zeitversatz", [block("b1", "a", 0, 3 * T)], {}, { transpose: 7, velocity_offset: -20, delay_ms: 30 }],
    ["Swing", [block("b1", "a", 0, 3 * T)], { grid: { steps: 16, swing: 0.6, rows: { 38: { swing: 0.2 } } } }, {}],
    ["Swing, Abschnitt beginnt mitten im Schrittpaar", [block("b1", "a", 0, 4 * T, { offset: 120 })], { grid: { steps: 16, swing: 0.6 } }, {}],
    ["Swing, zwei versetzte Blöcke", [block("b1", "a", 0, T + 840), block("b2", "a", T + 840, 2 * T)], { grid: { steps: 16, swing: 0.5 } }, {}],
    ["stumme Zeile und Solo", [block("b1", "a", 0, 3 * T)], { grid: { steps: 16, swing: 0, rows: { 36: { mute: true, solo: true }, 37: { solo: true }, 39: { solo: true } } } }, {}],
    ["Wirbel und Verschiebung, angeschnitten", [block("b1", "a", 0, T + 1000), block("b2", "a", T + 1000, 1500)],
      { notes: [[0, 400, 36, 90, { r: 3, s: 25 }], [700, 700, 38, 90, { r: 7 }], [960, 200, 40, 90, { s: -30 }], [1300, 600, 41, 90, { r: 4 }]] }, {}],
  ])("%s", (_, parts, muster, felder) => {
    klingtWieImSong(lied({ a: pat(T, NOTEN, muster) }, [spur("t", parts, felder)], eins), "A", T, 3 * T)
  })
  it("300 zufällige Songs: Der Platz klingt wie die an den Grenzen des Abschnitts geteilten Blöcke", () => {
    let verglichen = 0
    for (let nr = 1; nr <= 300; nr++) {
      const zufall = seededRandom(nr), bis = (n: number) => Math.floor(zufall() * n), oft = (p: number) => zufall() < p
      const muster = () => pat([960, T, 2000, 2 * T][bis(4)], Array.from({ length: 1 + bis(12) }, (): Note => [bis(960), 1 + bis(700), 60 + bis(4), 1 + bis(127),
        { ...(oft(0.4) && { r: 1 + bis(8) }), ...(oft(0.4) && { s: bis(200) - 100 }) }]), {
        grid: { steps: [8, 12, 15, 16][bis(4)], swing: oft(0.5) ? zufall() : 0, ...(oft(0.4) && { rows: { 60: { mute: oft(0.5), solo: oft(0.3) }, 61: { swing: zufall() } } }) } })
      const parts = Array.from({ length: 1 + bis(5) }, (_, i) => block(`b${i + 1}`, "ab"[bis(2)], bis(4000), 1 + bis(5000), { offset: bis(3000), mute: oft(0.2) }))
      const from = bis(3000), to = from + 100 + bis(4000)
      const s = lied({ a: muster(), b: muster() }, [spur("t", parts, { transpose: bis(9) - 4, velocity_offset: bis(41) - 20 })], [teil("Eins", from, to)])
      const n = fillSlots(s), pattern_id = midi(n).slots?.A
      const ids = parts.map((p) => p.id), links = splitParts(s, ids, from), geteilt = splitParts(links, midi(links).parts.map((p) => p.id), to)
      const wie = klang(geteilt, midi(geteilt).parts, from, to)
      expect(pattern_id === undefined ? [] : klang(n, [block("x", pattern_id, 0, to - from)], 0, to - from), `Song ${nr}`).toEqual(wie)
      expect(isSong(n)).toBe(true)
      verglichen += wie.length
    }
    expect(verglichen).toBeGreaterThan(1000)
  })
  it("Töne außerhalb von 0 bis 127 bleiben geschrieben, wie sie sind", () => {
    const s = lied({ a: pat(T, [[0, 100, 120, 90], [480, 100, 60, 90]]) }, [spur("t", [block("b1", "a", 0, 2 * T)], { transpose: 10 })], [teil("Eins", 0, 2 * T)])
    expect(platz(fillSlots(s), "A").notes.map((n) => n[2])).toEqual([120, 60, 120, 60])
  })
  it("Zusätze, Swing und stumme Zeilen stehen weiter im Pattern", () => {
    const rows: Record<string, GridRow> = { 36: { mute: true }, 38: { swing: 0.1 } }
    const s = lied({ a: pat(T, [[0, 100, 36, 90], [120, 100, 38, 90, { p: 0.4, r: 3, s: 12 }]], { grid: { steps: 16, swing: 0.5, rows } }) }, [spur("t", [block("b1", "a", 0, 2 * T)])], [teil("Eins", 0, 2 * T)])
    expect(platz(fillSlots(s), "A")).toMatchObject({ name: "Eins", grid: { steps: 32, swing: 0.5, rows },
      notes: [[0, 100, 36, 90], [120, 100, 38, 90, { p: 0.4, r: 3, s: 12 }], [T, 100, 36, 90], [T + 120, 100, 38, 90, { p: 0.4, r: 3, s: 12 }]] })
  })
  it("zwei Blöcke mit verschieden stummen Zeilen: Zu hören ist dasselbe", () => {
    const s = lied({ a: pat(T, NOTEN, { grid: { steps: 16, swing: 0, rows: { 36: { mute: true }, 37: { mute: true } } } }), b: pat(T, NOTEN, { grid: { steps: 16, swing: 0, rows: { 37: { mute: true } } } }) },
      [spur("t", [block("b1", "a", 0), block("b2", "b", T)])], [teil("Eins", 0, 2 * T)])
    klingtWieImSong(s, "A", 0, 2 * T)
    expect(platz(fillSlots(s), "A").grid.rows).toEqual({ 37: { mute: true } })
  })
})

describe("Regler", () => {
  const zustand = (s: Song, parts: Part[], stellen: number[], vorher: MidiEvent[] = []) => synthStates(midi(s), [
    ...vorher.map((event): FlatEvent => ({ time: -1, type: "event", event })),
    ...placeTrack(s.patterns, { ...midi(s), parts }, new Budget()).events.map(({ tick, event }): FlatEvent => ({ time: tick, type: "event", event })).sort((a, b) => a.time - b.time),
  ], stellen)
  const KOPF: MidiEvent[] = [[0, "cc", 7, 120], [0, "cc", 0, 8], [0, "program", 56], [0, "cc", 101, 0], [0, "cc", 100, 0], [0, "cc", 6, 12], [900, "bend", 9000], [1000, "cc", 64, 127], [1000, "cc", 74, 20]]
  const song = () => lied({ a: pat(3 * T, [...NOTEN, ...NOTEN.map(([t, d, p, v]): Note => [t + T, d, p + 3, v])], { events: [...KOPF, [T, "cc", 7, 80], [T + 500, "cc", 7, 60], [T + 600, "bend", 8192]] }) },
    [spur("t", [block("b1", "a", 0, 2 * T)])], [teil("Eins", 0, T), teil("Zwei", T, 2 * T)])
  it.each([["A", 0], ["B", T]] as const)("Platz %s beginnt mit dem Stand im Song, auch nach anderen Plätzen und im zweiten Durchlauf", (slot, from) => {
    const s = song(), n = fillSlots(s), id = midi(n).slots![slot]!, stellen = [0, 499, 501, 950, 1100, T - 1]
    const wie = zustand(s, midi(s).parts, stellen.map((x) => from + x))
    const verstellt: MidiEvent[] = [[0, "cc", 7, 1], [0, "cc", 32, 3], [0, "cc", 0, 5], [0, "program", 9], [0, "cc", 101, 0], [0, "cc", 100, 0], [0, "cc", 6, 24], [0, "bend", 100], [0, "cc", 74, 99], [0, "cc", 64, 127]]
    expect(zustand(n, [block("x", id, 0, 2 * T)], [...stellen, ...stellen.map((x) => T + x)])).toEqual([...wie, ...wie])
    expect(platz(n, slot).events.filter((e) => e[0] === 0 && e[1] === "cc" && e[2] === 7)).toHaveLength(1)
    // Bank LSB benutzt der Song nie, alles andere stellt der Platz selbst zurück.
    expect(zustand(n, [block("x", id, 0, T)], stellen, verstellt.filter((e) => e[2] !== 32))).toEqual(wie)
  })
  it("Regler mitten im Abschnitt bleiben, ein Stand-Block zählt zum Anfang", () => {
    const s = lied({ a: pat(), state1: pat(1, [], { events: [[0, "cc", 7, 33]] }) }, [spur("t", [block("state1", "state1", 0, 1), block("b1", "a", 0)])], [teil("Eins", 0, T)])
    expect(platz(fillSlots(s), "A").events).toEqual([[0, "cc", 7, 33]])
    expect(platz(fillSlots(song()), "B").events).toEqual(expect.arrayContaining([[500, "cc", 7, 60], [600, "bend", 8192]]))
  })
  it("ganzes Pattern verbunden, solange es seine Regler selbst einstellt; sonst eine Kopie mit Stand", () => {
    const mit = (events: MidiEvent[]) => lied({ a: pat(T, NOTEN, { events: [[0, "cc", 7, 50]] }), b: pat(T, hoeher(2), { events }) },
      [spur("t", [block("b1", "a", 0), block("b2", "b", T)])], [teil("Eins", 0, T), teil("Zwei", T, 2 * T)])
    expect(midi(fillSlots(mit([[0, "cc", 7, 90]]))).slots).toEqual({ A: "a", B: "b" })
    // Das Rad löst das Umschalten selbst, es muss nur am Ende wieder in der Mitte stehen.
    const rad = (ende: number) => fillSlots(lied({ a: pat(T, NOTEN, { events: [[500, "bend", 9000], [900, "bend", ende]] }) }, [spur("t", [block("b1", "a", 0)])], [teil("Eins", 0, T)]))
    expect([midi(rad(8192)).slots, midi(rad(9500)).slots, platz(rad(9500), "A").events[0]]).toEqual([{ A: "a" }, { A: "p1" }, [0, "bend", 8192]])
    const n = fillSlots(mit([]))
    expect([midi(n).slots, platz(n, "B").events, platz(n, "B").notes]).toEqual([{ A: "a", B: "p1" }, [[0, "cc", 7, 50]], hoeher(2)])
  })
})
