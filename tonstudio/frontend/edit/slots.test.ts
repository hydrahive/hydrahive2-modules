// Pattern-Plätze A bis H: belegen, kopieren, variieren, füllen und zu einer Folge im Song verketten.
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import { songToMidi } from "../midi/fromSong"
import { isSong } from "../studio/songCheck"
import type { MidiTrack, Note, Part, Pattern, SlotName, Song } from "../types"
import { fill, variation } from "./beat"
import { EditError, editErrorText } from "./errors"
import { dropUnusedPatterns, LIMITS, MAX_TICK, SLOTS } from "./limits"
import { assignSlot, chainSlots, clearSlot, copySlot, fillSlot, newSlot, slotOf, varySlot } from "./slots"

const T = 1920
const BEAT: Note[] = Array.from({ length: 16 }, (_, i): Note => [i * 120, 60, i % 8 === 4 ? 38 : i % 4 === 0 ? 36 : 42, 80])
const pat = (name: string, length = T, notes = BEAT): Pattern => ({ name, kind: "drums", length, grid: { steps: 16, swing: 0.2 }, notes, events: [[0, "cc", 7, 90]] })
const block = (id: string, pattern_id: string, tick_start: number, length = T, offset = 0): Part => ({ id, pattern_id, tick_start, length, offset, mute: false })
const spur = (id: string, felder: Partial<MidiTrack> = {}): MidiTrack => ({
  id, name: id, role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [], ...felder,
})
const lied = (felder: Partial<Song> = {}): Song => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [],
  patterns: { a: pat("A"), b: pat("B", 960, BEAT.slice(0, 8)), c: pat("C") },
  tracks: [spur("t1", { slots: { A: "a", B: "b" } }), spur("t2"), { ...spur("x"), kind: "audio", clips: [] } as unknown as Song["tracks"][number]],
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "", ...felder,
})
const t1 = (s: Song) => s.tracks[0] as MidiTrack
const mitBloecken = (...parts: Part[]) => lied({ tracks: [spur("t1", { slots: { A: "a", B: "b" }, parts }), spur("t2")] })
const lage = (s: Song) => t1(s).parts.map((p) => [p.id, p.pattern_id, p.tick_start, p.length, p.offset])
const fehler = (f: () => unknown) => { try { f() } catch (e) { return e as EditError } throw new Error("kein Fehler") }

describe("Plätze belegen und leeren", () => {
  it("belegt in der Reihenfolge A bis H, alles andere bleibt dasselbe Objekt", () => {
    const s = lied(), n = assignSlot(assignSlot(s, "t2", "H", "c"), "t2", "C", "a")
    expect(JSON.stringify((n.tracks[1] as MidiTrack).slots)).toBe('{"C":"a","H":"c"}')
    expect([n.patterns === s.patterns, n.tracks[0] === s.tracks[0], n.tracks[2] === s.tracks[2]]).toEqual([true, true, true])
    expect(isSong(n)).toBe(true)
  })
  it("leert, mit dem letzten Platz verschwindet das Feld, das Pattern bleibt vorerst", () => {
    const s = lied(), eins = clearSlot(s, "t1", "A"), keins = clearSlot(eins, "t1", "B")
    expect(t1(eins).slots).toEqual({ B: "b" })
    expect("slots" in t1(keins)).toBe(false)
    expect(keins.patterns).toBe(s.patterns)
  })
  it("slotOf nennt den ersten Platz", () => {
    const n = assignSlot(lied(), "t1", "D", "b")
    expect([slotOf(t1(n), "a"), slotOf(t1(n), "b"), slotOf(t1(n), "c"), slotOf(n.tracks[1], "a"), slotOf(n.tracks[2], "a")]).toEqual(["A", "B", undefined, undefined, undefined])
  })
  it("ohne Wirkung derselbe Song", () => {
    const s = lied(), falsch = "I" as SlotName
    for (const n of [
      assignSlot(s, "t1", "A", "a"), assignSlot(s, "t1", "A", "fehlt"), assignSlot(s, "t1", "A", "toString"), assignSlot(s, "t1", falsch, "a"), assignSlot(s, "x", "A", "a"),
      assignSlot(s, "fehlt", "A", "a"), clearSlot(s, "t1", "C"), clearSlot(s, "t2", "A"), clearSlot(s, "t1", falsch), copySlot(s, "t1", "A", "A"), copySlot(s, "t1", "C", "D"),
      copySlot(s, "t1", "A", falsch), copySlot(s, "x", "A", "B"), varySlot(s, "t1", "C", "D", 1, 1), varySlot(s, "t1", "A", "C", 1, 0), varySlot(s, "t1", "A", "C", 1, NaN),
      fillSlot(s, "t1", "C", "D", 1), newSlot(s, "t1", "A"), newSlot(s, "x", "A"), newSlot(s, "t1", falsch), newSlot(s, "fehlt", "A"),
    ]) expect(n).toBe(s)
  })
})

describe("Kopieren, Variieren, Füllen, Neu", () => {
  it("kopiert als eigenes Pattern; ein belegter Platz ändert seine Blöcke nicht", () => {
    const s = mitBloecken(block("b1", "b", 0, 960)), n = copySlot(s, "t1", "A", "B")
    expect([t1(n).slots, n.patterns.p1]).toEqual([{ A: "a", B: "p1" }, s.patterns.a])
    expect([n.patterns.p1 === s.patterns.a, n.patterns.b === s.patterns.b, t1(n).parts === t1(s).parts]).toEqual([false, true, true])
    expect(dropUnusedPatterns(n).patterns.b).toBe(s.patterns.b)
  })
  it("Variante und Füller sind die aus beat.ts, mit gleichem Startwert gleich, das Original bleibt", () => {
    const s = lied(), v = varySlot(s, "t1", "A", "C", 5, 0.8), f = fillSlot(s, "t1", "A", "D", 5)
    expect(v.patterns.p1).toEqual({ ...s.patterns.a, notes: variation(s.patterns.a, 5, 0.8).notes })
    expect(f.patterns.p1).toEqual({ ...s.patterns.a, notes: fill(s.patterns.a, 5).notes })
    expect([v.patterns.p1.notes, f.patterns.p1.notes]).not.toContainEqual(BEAT)
    expect([v.patterns.a === s.patterns.a, t1(v).slots, t1(f).slots]).toEqual([true, { A: "a", B: "b", C: "p1" }, { A: "a", B: "b", D: "p1" }])
    expect(varySlot(s, "t1", "A", "C", 5, 0.8)).toEqual(v)
    expect(varySlot(s, "t1", "A", "C", 6, 0.8)).not.toEqual(v)
  })
  it("auf denselben Platz: Der Platz bekommt das Neue, Blöcke behalten das Alte", () => {
    const s = mitBloecken(block("b1", "a", 0)), n = varySlot(s, "t1", "A", "A", 5, 1)
    expect([t1(n).slots!.A, t1(n).parts[0].pattern_id, n.patterns.a === s.patterns.a]).toEqual(["p1", "a", true])
  })
  it("Patterns mit gewöhnlichen Noten lassen sich nicht variieren oder füllen, aber kopieren", () => {
    const s = lied({ patterns: { a: { ...pat("A"), kind: "notes" }, b: pat("B") } })
    expect([varySlot(s, "t1", "A", "C", 1, 1), fillSlot(s, "t1", "A", "C", 1)].every((n) => n === s)).toBe(true)
    expect(copySlot(s, "t1", "A", "C").patterns.p1.kind).toBe("notes")
  })
  it.each([[4, 4, 1920, 16], [3, 4, 1440, 12], [6, 8, 1440, 12], [7, 8, 1680, 14], [5, 4, 2400, 20], [7, 16, 840, 14], [1, 64, 30, 8], [17, 4, 8160, 34], [99, 1, 190_080, 99]])(
    "neu im %i/%i-Takt: %i Ticks, %i Schritte", (num, den, length, steps) => {
      const s = lied({ signature_map: [{ tick: 0, num, den }, { tick: 190_080, num: 2, den: 4 }] }), n = newSlot(s, "t1", "C")
      expect(n.patterns.p1).toEqual({ name: "t1", kind: "drums", length, grid: { steps, swing: 0 }, notes: [], events: [] })
      expect(t1(n).slots!.C).toBe("p1")
    })
  it("alle acht Plätze, danach geht beim Aufräumen keiner verloren", () => {
    const voll = SLOTS.reduce((s, slot) => newSlot(s, "t2", slot), lied())
    const slots = (voll.tracks[1] as MidiTrack).slots!
    expect(new Set(Object.values(slots)).size).toBe(8)
    expect(Object.values(slots).every((id) => dropUnusedPatterns(voll).patterns[id])).toBe(true)
  })
  it("Grenzen des Songs: EditError, der Song bleibt", () => {
    const viel = Array.from({ length: 60_000 }, (): Note => [0, 1, 36, 100])
    expect(fehler(() => copySlot(lied({ patterns: { a: pat("A", T, viel), b: pat("B") } }), "t1", "A", "C"))).toMatchObject({ name: "EditError", code: "notes" })
  })
})

describe("Verketten", () => {
  it("legt je Buchstabe einen Block an, lückenlos und so lang wie sein Pattern", () => {
    const s = lied(), n = chainSlots(s, "t1", "AABA", 480)
    expect(lage(n)).toEqual([["b1", "a", 480, T, 0], ["b2", "a", 2400, T, 0], ["b3", "b", 4320, 960, 0], ["b4", "a", 5280, T, 0]])
    expect([n.patterns === s.patterns, n.tracks[1] === s.tracks[1], t1(n).slots === t1(s).slots]).toEqual([true, true, true])
  })
  it("ersetzt, was dort liegt; angeschnittene Blöcke bleiben außerhalb", () => {
    const frei = block("b9", "c", 9000), davor = block("b5", "c", 0, 960)
    const s = mitBloecken(davor, block("b1", "c", 960, 1440, 100), block("b2", "c", 2000, 500), block("b3", "c", 3000, 3000), frei)
    const n = chainSlots(s, "t1", "A", 1920)      // 1920 bis 3840
    expect(lage(n)).toEqual([
      ["b5", "c", 0, 960, 0], ["b1", "c", 960, 960, 100], ["b3", "c", 3840, 2160, 840], ["b9", "c", 9000, T, 0], ["b10", "a", 1920, T, 0],
    ])
    expect([t1(n).parts[0], t1(n).parts[3]].map((p, i) => p === [davor, frei][i])).toEqual([true, true])
  })
  it("mitten in einem langen Block bleiben beide Enden, das hintere spielt weiter wie vorher", () => {
    const s = mitBloecken(block("b1", "c", 0, 4 * T, 240)), n = chainSlots(s, "t1", "B", T + 100)
    expect(lage(n)).toEqual([["b1", "c", 0, T + 100, 240], ["b2", "c", T + 1060, 3 * T - 1060, 1300], ["b3", "b", T + 100, 960, 0]])
    const noten = (x: Song) => flattenSong(x)[0].events.filter((e) => e.type === "on" && e.time >= (T + 1060) / 960).map((e) => [e.time.toFixed(6), "pitch" in e && e.pitch])
    expect(noten(n)).toEqual(noten(s))
    expect(noten(n).length).toBeGreaterThan(30)
  })
  it("Blöcke, die nur anstoßen, bleiben; Stand-Blöcke des Songablaufs auch, und zwar vorn", () => {
    const s = mitBloecken(block("state1", "stand", T, 1), block("b1", "c", 0), block("b2", "c", 2 * T))
    const mit = { ...s, patterns: { ...s.patterns, stand: { ...pat("", 1, []), kind: "notes" as const } } }
    const n = chainSlots(mit, "t1", "A", T)
    expect(t1(n).parts.map((p) => p.id)).toEqual(["state1", "b1", "b2", "b3"])
    expect(t1(n).parts.slice(0, 3).every((p, i) => p === t1(mit).parts[i])).toBe(true)
  })
  it("dieselbe Folge noch einmal, leere Folge, falsche Spur oder Stelle: derselbe Song", () => {
    const n = chainSlots(lied(), "t1", "ABA", 0)
    for (const x of [chainSlots(n, "t1", "ABA", 0), chainSlots(n, "t1", "", 0), chainSlots(n, "fehlt", "A", 0), chainSlots(n, "x", "A", 0), chainSlots(n, "t1", "A", NaN)]) expect(x).toBe(n)
    expect(chainSlots(n, "t1", "A", -50)).toBe(n)      // gilt ab 0, dort liegt A schon
    const still = { ...n, tracks: n.tracks.map((t) => (t === t1(n) ? { ...t1(n), parts: t1(n).parts.map((p) => ({ ...p, mute: true })) } : t)) }
    expect(t1(chainSlots(still, "t1", "ABA", 0)).parts.some((p) => p.mute)).toBe(false)
  })
  it("Fehler nennen den Platz auf Deutsch und Englisch", () => {
    const s = lied()
    const leer = fehler(() => chainSlots(s, "t1", "AC", 0)), fremd = fehler(() => chainSlots(s, "t1", "A$&", 0))
    expect([leer.code, leer.limit, editErrorText(leer, "de"), editErrorText(leer, "en")])
      .toEqual(["slot_empty", "C", "Auf Platz C liegt noch kein Pattern.", "There is no pattern in slot C yet."])
    expect([fremd.code, fremd.limit]).toEqual(["slot_unknown", "$"])
    expect(fremd.message).toContain("„$“")
    for (const chain of ["a", "A A", "I", "Ä", "🥁", "A\n"]) expect(fehler(() => chainSlots(s, "t1", chain, 0)).code, chain).toBe("slot_unknown")
    expect(fehler(() => chainSlots(s, "t2", "A", 0)).code).toBe("slot_empty")
  })
  it("zu viele Blöcke, zu lang", () => {
    const s = lied(), voll = "A".repeat(LIMITS.parts)
    expect(t1(chainSlots(s, "t1", voll, 0)).parts).toHaveLength(LIMITS.parts)
    expect(fehler(() => chainSlots(s, "t1", `${voll}A`, 0))).toMatchObject({ code: "parts", limit: LIMITS.parts })
    expect(fehler(() => chainSlots(mitBloecken(block("b1", "a", 5000 * T)), "t1", voll, 0)).code).toBe("parts")
    expect(t1(chainSlots(s, "t1", "A", MAX_TICK - T)).parts).toHaveLength(1)
    expect(fehler(() => chainSlots(s, "t1", "A", MAX_TICK - T + 1)).code).toBe("ticks")
  })
})

it("MIDI-Export einer Kette: dieselbe Datei wie bei einzeln gelegten Blöcken", () => {
  const kette = chainSlots(lied(), "t1", "AABA", 0)
  const einzeln = mitBloecken(block("b1", "a", 0), block("b2", "a", T), block("b3", "b", 2 * T, 960), block("b4", "a", 2 * T + 960))
  const datei = (s: Song) => new Uint8Array(songToMidi({ ...s, tracks: [s.tracks[0]] }))
  expect(datei(kette)).toEqual(datei(einzeln))
  expect(flattenSong(kette)[0].events.filter((e) => e.type === "on")).toHaveLength(3 * 16 + 8)
})

it("Laden und Speichern im Browser fügt älteren Songs kein Feld hinzu", () => {
  const alt = lied({ tracks: [spur("t1", { parts: [block("b1", "a", 0)] })] })
  const text = JSON.stringify(alt)
  const geladen: unknown = JSON.parse(text)
  expect(isSong(geladen)).toBe(true)
  expect(JSON.stringify(dropUnusedPatterns({ ...(geladen as Song), patterns: { a: alt.patterns.a } }).tracks)).toBe(JSON.stringify(alt.tracks))
  expect(text).not.toContain("slots")
})
