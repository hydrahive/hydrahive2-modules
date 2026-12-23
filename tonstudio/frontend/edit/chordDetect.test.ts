// Akkorde erkennen. Die Trefferquote zählt an erzeugten Begleitungen mit bekannter Lösung.
import { describe, expect, it } from "vitest"
import type { MidiTrack, Note, Part, Pattern, Song } from "../types"
import { chordTones, QUALITIES, spellChord, type Quality } from "./chordNames"
import { detectChords, type DetectOptions } from "./chordDetect"

const T = 1920
const pat = (notes: Note[], length: number, kind: Pattern["kind"] = "notes"): Pattern => ({ name: "", kind, length, grid: { steps: 16, swing: 0 }, notes, events: [] })
const spur = (id: string, o: Partial<MidiTrack> = {}, part: Partial<Part> = {}): MidiTrack => ({
  id, kind: "midi", name: id, role: "other", mute: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
  parts: [{ id: `b${id}`, pattern_id: id, tick_start: 0, length: 64 * T, offset: 0, mute: false, ...part }], ...o,
}) as unknown as MidiTrack
const lied = (o: Partial<Song>): Song => ({ title: "T", key: null, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {}, tracks: [], ...o }) as unknown as Song
const griff = (tick: number, dauer: number, ...p: number[]): Note[] => p.map((x) => [tick, dauer, x, 90])
/** Eine Spur, die nur so lang ist wie ihre Takte */
const klavier = (takte: number, notes: Note[], o: Partial<Song> = {}) => lied({ patterns: { a: pat(notes, takte * T) }, tracks: [spur("a", {}, { length: takte * T })], ...o })
const namen = (s: Song) => s.chords.map((c) => `${c.tick / T}:${c.name}`)
const los = (s: Song, o: Partial<DetectOptions> = {}) => detectChords(s, { per: "bar", ...o })

const CGAF = [...griff(0, T, 48, 60, 64, 67), ...griff(T, T, 43, 59, 62, 67), ...griff(2 * T, T, 45, 60, 64, 69), ...griff(3 * T, T, 41, 60, 65, 69)]

describe("Akkorde erkennen", () => {
  it("je Takt, gleiche Nachbarn nur einmal, Umkehrung mit Basston", () => {
    expect(namen(los(klavier(4, CGAF)))).toEqual(["0:C", "1:G", "2:Am", "3:F"])
    expect(namen(los(klavier(3, [...griff(0, 2 * T, 48, 64, 67), ...griff(2 * T, T, 40, 60, 67)])))).toEqual(["0:C", "2:C/E"])
  })
  it("je halbem Takt, ungerade Takte auf ganze Zählzeiten", () => {
    const halb = [...griff(0, 960, 48, 64, 67), ...griff(960, 960, 43, 59, 62)]
    expect(namen(los(klavier(1, halb), { per: "half" }))).toEqual(["0:C", "0.5:G"])
    const walzer = lied({ patterns: { a: pat([...griff(0, 960, 48, 64, 67), ...griff(960, 480, 43, 59, 62)], 1440) }, tracks: [spur("a", {}, { length: 1440 })], signature_map: [{ tick: 0, num: 3, den: 4 }] })
    expect(los(walzer, { per: "half" }).chords).toEqual([{ tick: 0, name: "C" }, { tick: 960, name: "G" }])
  })
  it("folgt Taktwechseln, Wiederholung und Transponieren", () => {
    const s = lied({ patterns: { a: pat(griff(0, 480, 48, 64, 67), 480) }, tracks: [spur("a", { transpose: 2 }, { length: 3 * T })], signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: T, num: 3, den: 4 }] })
    expect(namen(los(s))).toEqual(["0:D"])
    const w = klavier(2, [...griff(0, T, 48, 64, 67), ...griff(T, 1440, 43, 59, 62), ...griff(T + 1440, 480, 45, 60, 64)], { signature_map: s.signature_map })
    expect(los(w).chords.map((c) => c.tick)).toEqual([0, T, T + 1440])
  })
  it("N.C. statt raten: Einzelton, Quinte, zwei Töne, Tonleiter, Cluster, Pause", () => {
    const c = griff(0, T, 48, 64, 67)
    const wenig: Note[][] = [griff(T, T, 48), griff(T, T, 36, 43, 48), griff(T, T, 48, 52), [60, 62, 64, 65, 67, 69, 71, 72].flatMap((p, i) => griff(T + i * 240, 240, p)), griff(T, T, 60, 61, 62, 63), []]
    for (const n of wenig) expect(namen(los(klavier(3, [...c, ...n, ...griff(2 * T, T, 48, 64, 67)])))).toEqual(["0:C", "1:N.C.", "2:C"])
    expect(namen(los(klavier(2, griff(T, T, 48, 64, 67))))).toEqual(["1:C"])
  })
  it("Schlagzeug, Geräusche, stumme Blöcke und stumme Spuren zählen nicht", () => {
    const stoerer = pat(griff(0, T, 37, 42, 46, 49), T), laut = { length: 4 * T }
    const basis = klavier(4, CGAF)
    const mit = (t: MidiTrack, p = stoerer): Song => ({ ...basis, patterns: { ...basis.patterns, x: p }, tracks: [...basis.tracks, t] })
    const i = spur("x").instrument
    for (const s of [mit(spur("x", { role: "drums" }, laut)), mit(spur("x", { instrument: { ...i, drums: true } }, laut)), mit(spur("x", { instrument: { ...i, program: 118 } }, laut)),
      mit(spur("x", {}, { ...laut, mute: true })), mit(spur("x", { mute: true }, laut)), mit(spur("x", {}, laut), { ...stoerer, kind: "drums" })]) expect(los(s).chords).toEqual(los(basis).chords)
    expect(los(mit(spur("x", {}, laut))).chords).not.toEqual(los(basis).chords)
  })
  it("vorhandene Akkorde bleiben, außer der Aufrufer will es anders", () => {
    const hand = [{ tick: T, name: "Em7" }, { tick: 2 * T + 960, name: "Refrain?" }]
    const s = klavier(4, CGAF, { chords: hand }), n = los(s)
    expect(namen(n)).toEqual(["0:C", "1:Em7", "2:Am", "2.5:Refrain?", "3:F"])
    expect([n.chords[1] === hand[0], n.chords[3] === hand[1], los(n) === n]).toEqual([true, true, true])
    expect(namen(los(s, { overwrite: true }))).toEqual(["0:C", "1:G", "2:Am", "3:F"])
  })
  it("Bereich: davor und dahinter gilt, was vorher galt", () => {
    const s = klavier(4, CGAF, { chords: [{ tick: 0, name: "Dm" }] })
    expect(namen(los(s, { from: T, to: 3 * T }))).toEqual(["0:Dm", "1:G", "2:Am", "3:Dm"])
    expect(namen(los(klavier(4, CGAF), { from: T, to: 2 * T }))).toEqual(["1:G", "2:N.C."])
    expect(namen(los(s, { from: 0, to: T, overwrite: true }))).toEqual(["0:C", "1:Dm"])
    const kurz = CGAF.slice(0, 4)
    expect(namen(los(klavier(1, kurz), { to: 3 * T }))).toEqual(["0:C", "1:N.C."])
    expect(namen(los(klavier(1, kurz, { chords: [{ tick: T, name: "G" }] }), { to: 3 * T }))).toEqual(["0:C", "1:G"])
  })
  it("ohne Wirkung derselbe Song", () => {
    const fertig = los(klavier(4, CGAF)), leer = lied({ chords: [{ tick: 0, name: "C" }] })
    expect([los(fertig) === fertig, los(fertig, { overwrite: true }) === fertig, los(leer, { overwrite: true }) === leer, los(fertig, { from: 5, to: 5 }) === fertig, los(fertig, { from: NaN }) === fertig]).toEqual([true, true, true, true, true])
  })
  it("schreibt nach der Tonart des Songs", () => {
    const s = klavier(1, griff(0, T, 44, 60, 63))
    expect([los(s).chords[0].name, los({ ...s, key: "E major" }).chords[0].name]).toEqual(["Ab", "G#"])
  })
  it("sehr lange Noten über sehr viele Takte brechen ab, statt den Browser anzuhalten", () => {
    const lang = 30_000 * T
    expect(() => los(lied({ patterns: { a: pat(griff(0, lang, 60, 64, 67), lang) }, tracks: [spur("a", {}, { length: lang })] }))).toThrow("20.000")
    const viele = 15_000 * T
    expect(() => los(lied({ patterns: { a: pat(Array.from({ length: 400 }, (_, i): Note => [i, viele, 60, 90]), viele) }, tracks: [spur("a", {}, { length: viele })] }))).toThrow("zu viele Noten")
  })
})

/** Wiederholbarer Zufall (mulberry32) */
function zufall(seed: number) {
  let a = seed
  return (n: number) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * n)
  }
}
type Art = "grund" | "umkehrung" | "bass" | "durchgang"
const LEITER = [0, 2, 4, 5, 7, 9, 11]
/**
 * Ein Takt Begleitung: Bass auf 1 (und 3), Akkord als Fläche, Viertel oder Achtel-Arpeggio in zufälliger Lage.
 * `durchgang`: dazu eine Melodie in Achteln, auf den Schlägen Akkordtöne, dazwischen Nachbartöne der Leiter.
 */
function takt(w: (n: number) => number, at: number, root: number, q: Quality, art: Art): { bass: number; notes: Note[] } {
  const stufen: readonly number[] = QUALITIES[q]
  const toene = stufen.map((n) => root + n)
  const bass = art === "umkehrung" ? (root + stufen[1 + w(stufen.length - 1)]) % 12 : root
  const unten = 36 + bass, zeit = () => w(31) - 15
  const auf = (t: number) => Math.max(0, at + t + zeit())
  const notes: Note[] = art === "bass"
    ? [0, 480, 960, 1440].map((t, i): Note => [auf(t), 440, [unten, unten + stufen[2], unten + 12, unten + (w(2) ? stufen[2] : 11)][i], 100])      // Grundton, Quinte, Oktave, Durchgang
    : [[auf(0), 900, unten, 100], [auf(960), 900, unten, 95]]
  const lage = toene.map((p) => 60 + (p % 12) - (w(2) ? 12 : 0))
  const form = w(3)
  if (form === 0) for (const p of lage) notes.push([auf(0), 1880, p, 80])
  else if (form === 1) for (let i = 0; i < 4; i++) for (const p of lage) notes.push([auf(i * 480), 300, p, 80])
  else for (let i = 0; i < 8; i++) notes.push([auf(i * 240), 230, lage[i % lage.length], 80])
  if (art === "durchgang") for (let i = 0; i < 8; i++) {
    const stufe = stufen[w(stufen.length)]
    const nachbarn = LEITER.filter((l) => l !== stufe).sort((a, b) => Math.abs(a - stufe) - Math.abs(b - stufe))
    notes.push([auf(i * 240), 220, 72 + ((root + (i % 2 === 0 ? stufe : nachbarn[w(2)])) % 12), 90])
  }
  return { bass, notes }
}
const gleich = (a: string, b: string) => {
  const [x, y] = [chordTones(a)!, chordTones(b)!]
  return x.bass === y.bass && [...x.tones].sort().join() === [...y.tones].sort().join()
}
/** Diese Töne gehören bei uns zu genau einem Akkord. C6 = Am7/C, Csus2 = Gsus4/C und Caug = Eaug/C heißen nach dem Bass. */
const EINDEUTIG = new Set<Quality>(["", "m", "7", "maj7", "dim", "9"])
function quote(art: Art, seed: number, takte = 1100) {
  const w = zufall(seed), arten = Object.keys(QUALITIES) as Quality[]
  const soll: { name: string; q: Quality }[] = [], notes: Note[] = []
  for (let i = 0; i < takte; i++) {
    const root = w(12), q = arten[i % arten.length]
    const t = takt(w, i * T, root, q, art)
    soll.push({ q, name: spellChord(root, q, t.bass, null) })
    notes.push(...t.notes)
  }
  const s = los(klavier(takte, notes))
  const fertig = soll.map((x, i) => ({ ...x, ist: s.chords.findLast((c) => c.tick <= i * T)?.name ?? "N.C." }))
  const anteil = (liste: typeof fertig, ok: (x: (typeof fertig)[number]) => boolean) => liste.filter(ok).length / liste.length
  expect(new Set(s.chords.map((c) => c.tick)).size).toBe(s.chords.length)
  return {
    name: anteil(fertig, (x) => x.name === x.ist),
    eindeutig: anteil(fertig.filter((x) => EINDEUTIG.has(x.q)), (x) => x.name === x.ist),
    toene: anteil(fertig, (x) => gleich(x.name, x.ist)),
  }
}

// Alle elf Akkordarten gleich oft, zufällige Grundtöne. Die Gewichte sind mit Startwert 1 abgestimmt, gemessen wird mit 2 bis 6.
describe("Trefferquote an erzeugten Begleitungen (je 5 × 1100 Takte)", () => {
  it.each<[Art, number, number, number]>([
    ["grund", 1, 1, 1], ["umkehrung", 0.6, 1, 1], ["bass", 0.94, 0.91, 0.94], ["durchgang", 0.95, 0.95, 0.95],
  ])("%s", (art, name, eindeutig, toene) => {
    const alle = [2, 3, 4, 5, 6].map((seed) => quote(art, seed))
    const mittel = (k: keyof (typeof alle)[number]) => alle.reduce((sum, q) => sum + q[k], 0) / alle.length
    if (process.env.QUOTE) console.log("QUOTE", art, mittel("name").toFixed(4), mittel("eindeutig").toFixed(4), mittel("toene").toFixed(4))
    expect(mittel("name")).toBeGreaterThanOrEqual(name)
    expect(mittel("eindeutig")).toBeGreaterThanOrEqual(eindeutig)
    expect(mittel("toene")).toBeGreaterThanOrEqual(toene)
  })
})
