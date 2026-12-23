// Blöcke ändern. Verglichen wird, was klingt (`flattenSong`), nicht nur, was in den Feldern steht.
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import { seededRandom } from "../core/random"
import { failureText } from "../studio/failure"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Song, Track } from "../types"
import { EditError } from "./errors"
import { dropUnusedPatterns, LIMITS, MAX_TICK } from "./limits"
import { addedParts, copyParts, deleteParts, glueParts, moveParts, muteParts, releaseParts, resizeEnd, resizeStart, splitParts } from "./parts"

const pat = (length: number, notes: Note[], events: MidiEvent[] = []): Pattern =>
  ({ name: `P${length}`, kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
const block = (id: string, pattern_id: string, tick_start: number, length: number, offset = 0, mute = false): Part =>
  ({ id, pattern_id, tick_start, length, offset, mute })
const spur = (id: string, ...parts: Part[]) => ({
  id, kind: "midi", name: id, transpose: 0, velocity_offset: 0, delay_ms: 0, mute: false, solo: false, parts,
}) as unknown as MidiTrack
const audio = { id: "x", kind: "audio", clips: [] } as unknown as Track
const lied = (patterns: Song["patterns"], ...tracks: Track[]) =>
  ({ title: "T", tempo_map: [{ tick: 0, bpm: 120 }, { tick: 3000, bpm: 90 }], signature_map: [], chords: [], sections: [], patterns, tracks }) as unknown as Song

/**
 * Vier Viertel, die letzte Note ragt über das Pattern hinaus, dazu Bank vor Programm am selben Tick.
 * Der Zusatz muss mitkommen. Er würfelt nicht: Kopien und geklebte Blöcke fallen neu.
 */
const P = pat(1920, [[0, 400, 60, 100], [480, 960, 62, 90], [960, 100, 64, 80, { p: 1 }], [1440, 900, 65, 70]],
  [[0, "cc", 7, 90], [960, "cc", 0, 8], [960, "program", 5], [1700, "bend", 9000]])
const Q = pat(960, [[0, 480, 40, 100], [500, 100, 41, 100]])
const teile = (s: Song, spurId = "a") => (s.tracks.find((t) => t.id === spurId) as MidiTrack).parts
const kurz = (s: Song, spurId = "a") => teile(s, spurId).map((p) => [p.id, p.pattern_id, p.tick_start, p.length, p.offset])
/**
 * Was klingt, unabhängig davon, in welchem Pattern es steht: ohne den Tick im Ereignis (er zählt ab Pattern-Anfang, es
 * gilt `time`), gleichzeitige Noten-Enden nach Tonhöhe. Die Reihenfolge der Regler bleibt geprüft.
 */
const klang = (s: Song) => flattenSong(s).map(({ trackId, events }) => ({
  trackId, events: events.map((e) => (e.type === "event" ? { ...e, event: e.event.slice(1) } : e))
    .sort((a, b) => a.time - b.time || (a.type === "off" && b.type === "off" ? a.pitch - b.pitch : 0)),
}))
/** Noten einer Spur: [Anfang in ms, Tonhöhe] */
const toene = (s: Song, spurId = "a") => klang(s).find((t) => t.trackId === spurId)!.events
  .flatMap((e) => (e.type === "on" ? [[Math.round(e.time * 1000), e.pitch]] : []))
const basis = () => lied({ p: P, q: Q }, spur("a", block("b1", "p", 0, 1920), block("b2", "q", 1920, 960)), audio, spur("b", block("b3", "p", 0, 1920)), spur("c"))

describe("Verschieben", () => {
  it("in der Zeit, die Gruppe hält am Songanfang zusammen an", () => {
    expect(kurz(moveParts(basis(), ["b1", "b2"], { ticks: 480 })).map((x) => x[2])).toEqual([480, 2400])
    const s = moveParts(basis(), ["b2"], { ticks: -500 })
    expect(kurz(moveParts(s, ["b2", "b3"], { ticks: 100 })).map((x) => x[2])).toEqual([0, 1520])
    expect(moveParts(s, ["b2", "b3"], { ticks: -900 })).toBe(s)
  })
  it("auf andere Spuren, Audiospuren zählen nicht, die Abstände bleiben", () => {
    const s = basis(), n = moveParts(s, ["b1", "b3"], { ticks: 10, tracks: 1 })
    expect([kurz(n), kurz(n, "b"), kurz(n, "c")]).toEqual([[["b2", "q", 1920, 960, 0]], [["b1", "p", 10, 1920, 0]], [["b3", "p", 10, 1920, 0]]])
    expect(n.tracks[1]).toBe(audio)
    expect(teile(n)[0]).toBe(teile(s)[1])
    expect(moveParts(s, ["b1", "b3"], { ticks: 0, tracks: 9 })).toEqual(moveParts(s, ["b1", "b3"], { ticks: 0, tracks: 1 }))
    expect(moveParts(s, ["b1"], { ticks: 0, tracks: -1 })).toBe(s)
  })
})

describe("Anfang und Ende ziehen", () => {
  it("der Inhalt bleibt an seiner Stelle", () => {
    const s = moveParts(basis(), ["b1", "b2"], { ticks: 1920 })
    const kuerzer = resizeStart(s, ["b1"], 480)
    expect(kurz(kuerzer)[0]).toEqual(["b1", "p", 2400, 1440, 480])
    expect(toene(kuerzer)).toEqual(toene(s).slice(1))
    expect(klang(resizeStart(kuerzer, ["b1"], -480))).toEqual(klang(s))
  })
  it("nach links über das Pattern hinaus kommt die Wiederholung hervor", () => {
    const s = lied({ q: Q }, spur("a", block("b1", "q", 1920, 960)))
    const n = resizeStart(s, ["b1"], -1440)
    expect(kurz(n)).toEqual([["b1", "q", 480, 2400, 480]])
    expect(klang(n)).toEqual(klang(lied({ q: Q }, spur("a", block("b1", "q", 480, 2400, 1440)))))
    expect(toene(n).map((x) => x[1])).toEqual([41, 40, 41, 40, 41])
  })
  it("Ende: wiederholt, kürzt höchstens bis zur kleinsten Länge, Grenzen des Songs", () => {
    const s = basis()
    expect(toene(resizeEnd(s, ["b3"], 1920), "b")).toHaveLength(8)
    expect(kurz(resizeEnd(s, ["b1", "b2"], -5000, 240)).map((x) => x[3])).toEqual([1200, 240])
    expect(kurz(resizeStart(s, ["b2"], 5000)).map((x) => x[3])).toEqual([1920, 1])
    expect(resizeStart(s, ["b1"], -10)).toBe(s)
    expect(resizeEnd(s, ["b1"], NaN)).toBe(s)
    const weit = moveParts(s, ["b2"], { ticks: 5e9 })
    expect(kurz(weit)[1][2]).toBe(MAX_TICK - 960)
    expect(resizeEnd(weit, ["b2"], 1)).toBe(weit)
  })
})

describe("Teilen und Kleben", () => {
  it("teilt nur Blöcke, in denen die Stelle liegt, mehrere Spuren zugleich", () => {
    const s = basis(), n = splitParts(s, ["b1", "b2", "b3"], 1000)
    expect(kurz(n)).toEqual([["b1", "p", 0, 1000, 0], ["b4", "p", 1000, 920, 1000], ["b2", "q", 1920, 960, 0]])
    expect(kurz(n, "b").map((x) => x[0])).toEqual(["b3", "b5"])
    expect([n.patterns, teile(n)[2]]).toEqual([s.patterns, teile(s)[1]])
    expect(teile(n)[2]).toBe(teile(s)[1])
    expect(addedParts(s, n)).toEqual(["b4", "b5"])
    for (const rand of [0, 1920, 9999]) expect(splitParts(s, ["b1"], rand)).toBe(s)
  })
  it.each([[0, 1920], [700, 1920], [0, 5000], [1500, 7001], [4000, 900]])("Versatz %i, Länge %i: teilen und kleben klingt wie vorher", (offset, length) => {
    const s = lied({ p: P }, spur("a", block("b1", "p", 100, length, offset)))
    for (const stelle of [101, 580, 700, 999]) {
      let n = splitParts(s, ["b1"], stelle)
      n = splitParts(n, teile(n).map((p) => p.id), stelle + 300)
      expect(teile(n).length).toBeGreaterThan(1)
      const geklebt = glueParts(n, teile(n).map((p) => p.id))
      expect(teile(geklebt)).toHaveLength(1)
      expect(geklebt.patterns).toEqual(s.patterns)
      expect(flattenSong(geklebt)).toEqual(flattenSong(s))
    }
  })
  it("verschiedene Patterns mit Lücke, Versatz und Wiederholung: ein Block, derselbe Klang", () => {
    const s = lied({ p: P, q: Q }, spur("a", block("b2", "q", 4000, 2500, 300), block("b1", "p", 480, 3000, 700), block("b3", "p", 3900, 700)), spur("b", block("b4", "p", 0, 1920)))
    const n = glueParts(s, ["b1", "b2", "b3", "b4"])
    expect(kurz(n)).toEqual([["b1", "p1", 480, 6020, 0]])
    expect(klang(n)).toEqual(klang(s))
    expect([n.patterns.p1.name, n.patterns.p1.notes.filter((x) => x[4])]).toEqual(["P1920", [[260, 100, 64, 80, { p: 1 }], [2180, 100, 64, 80, { p: 1 }]]])
    expect([n.patterns.p, n.tracks[1]]).toEqual([P, s.tracks[1]])
    expect(n.tracks[1]).toBe(s.tracks[1])
    expect(P.notes[0]).toEqual([0, 400, 60, 100])
  })
  it("mit Swing klingt ein Ausschnitt nach dem Lösen, Kopieren und Kleben wie vorher, auch krumm geschnitten", () => {
    const random = seededRandom(5)
    const pick = (n: number) => Math.floor(random() * n)
    let geklebt = 0
    for (const [length, steps] of [[1920, 16], [1920, 12], [1680, 14], [3840, 32]]) {
      const noten = Array.from({ length: steps }, (_, i): Note => [Math.round((i * length) / steps), 40, 36 + (i % 3), 100])
      const beat = { ...pat(length, [...noten, [333, 50, 60, 80]]), grid: { steps, swing: 0.6, rows: { 37: { swing: 0 } } } }
      for (let i = 0; i < 40; i++) {
        const [von, bis] = [1 + pick(length - 2), 1 + pick(length - 2)].sort((x, y) => x - y)
        if (von === bis) continue
        const s = lied({ p: beat }, spur("a", block("b1", "p", 0, von), block("b2", "p", von, bis - von, von), block("b3", "p", bis, length - bis, bis)))
        expect(toene(releaseParts(s, ["b1", "b2"]))).toEqual(toene(s))
        const kopie = copyParts(deleteParts(s, ["b1", "b3"]), ["b2"], { ticks: 0 })
        expect(toene(deleteParts(kopie, ["b2"]))).toEqual(toene(deleteParts(s, ["b1", "b3"])))
        const luecke = deleteParts(s, ["b2"])
        // Am Blockende hält das Ende eine swingende Note auf. Nach dem Kleben ist dort keins mehr, dann swingt sie ganz.
        const spaet = (0.6 * length) / steps / 2
        const gebremst = beat.notes.some(([tick]) => tick < von && tick + spaet > von - 1)
        if (!gebremst) expect(toene(glueParts(luecke, ["b1", "b3"]))).toEqual(toene(luecke))
        geklebt += gebremst ? 0 : 1
      }
    }
    expect(geklebt).toBeGreaterThan(80)
  })
  it("die Schrittlänge des Rasters bleibt, auch bei Ausschnitten; höchstens 256 Schritte", () => {
    const raster = { steps: 16, swing: 0.5, rows: { 40: { swing: 0 }, 41: { swing: 0 } } }
    const beat = { ...P, grid: raster }
    const s = lied({ p: beat, q: Q }, spur("a", block("b1", "p", 0, 1920), block("b2", "q", 1920, 960), block("b3", "p", 3840, 1920)))
    const n = glueParts(s, ["b1", "b2"])
    expect([n.patterns.p1.length, n.patterns.p1.grid]).toEqual([2880, { ...raster, steps: 24 }])
    expect(klang(n)).toEqual(klang(s))
    expect(releaseParts(splitParts(s, ["b1"], 480), ["b1"]).patterns.p1.grid.steps).toBe(4)
    expect(releaseParts(splitParts(s, ["b1"], 10), ["b1"]).patterns.p1.grid.steps).toBe(2)          // mit Swing immer ganze Paare
    expect(glueParts(moveParts(s, ["b3"], { ticks: 90_000 }), ["b1", "b3"]).patterns.p1.grid.steps).toBe(256)
    // Gleiche Länge: dasselbe Raster
    expect(releaseParts(s, ["b1"]).patterns.p1.grid).toBe(raster)
    expect(beat.grid.steps).toBe(16)
  })
  it("stumme Blöcke werden nicht hörbar", () => {
    const s = lied({ p: P, q: Q }, spur("a", block("b1", "p", 0, 1920), block("b2", "q", 1920, 960, 0, true), block("b3", "q", 2880, 960)))
    const n = glueParts(s, ["b1", "b2", "b3"])
    expect(teile(n).map((p) => [p.id, p.mute])).toEqual([["b1", false], ["b2", true]])
    expect(klang(n)).toEqual(klang(s))
    expect(glueParts(s, ["b1", "b2"])).toBe(s)
  })
})

describe("Kopien", () => {
  const neueNote = (s: Song, id: string): Song => ({ ...s, patterns: { ...s.patterns, [id]: { ...s.patterns[id], notes: [[240, 10, 99, 100], ...s.patterns[id].notes] } } })
  const hat99 = (s: Song, spurId: string) => toene(s, spurId).filter((x) => x[1] === 99).length

  it("Geister-Kopien über mehrere Spuren: Eine Änderung wirkt in allen Blöcken, nach dem Lösen nur noch dort", () => {
    const s = basis()
    const g = copyParts(copyParts(s, ["b1", "b3"], { ticks: 3840 }, true), ["b1"], { ticks: 0, tracks: 2 }, true)
    expect(g.patterns).toBe(s.patterns)
    expect(addedParts(s, g).sort()).toEqual(["b4", "b5", "b6"])
    const alle = neueNote(g, "p")
    expect(["a", "b", "c"].map((t) => hat99(alle, t))).toEqual([2, 2, 1])

    const frei = releaseParts(g, ["b4", "b6"])
    expect(klang(frei)).toEqual(klang(g))
    expect(frei.patterns.p).toBe(P)
    const ids = [teile(frei)[2].pattern_id, teile(frei, "c")[0].pattern_id]
    expect(new Set([...ids, "p", "q"]).size).toBe(4)
    expect(["a", "b", "c"].map((t) => hat99(neueNote(frei, "p"), t))).toEqual([1, 2, 0])
    expect(["a", "b", "c"].map((t) => hat99(neueNote(frei, ids[0]), t))).toEqual([1, 0, 0])
    expect(frei.tracks[2]).toBe(g.tracks[2])
  })
  it("Lösen: Wer ein Pattern allein benutzt, behält es; alle gewählt heißt jeder ein eigenes", () => {
    const s = basis()
    expect(releaseParts(s, ["b2"])).toBe(s)
    const n = releaseParts(s, ["b1", "b3"])
    expect([teile(n)[0].pattern_id, teile(n, "b")[0].pattern_id]).toEqual(["p1", "p"])
    expect(releaseParts(n, ["b1", "b3"])).toBe(n)
  })
  it("ein Ausschnitt nimmt nur seine Noten mit, eine Wiederholung das ganze Pattern", () => {
    const s = splitParts(basis(), ["b1"], 480), rechts = addedParts(basis(), s)
    const n = releaseParts(s, rechts)
    expect(klang(n)).toEqual(klang(s))
    expect(teile(n)[1]).toMatchObject({ offset: 0, length: 1440 })
    expect(n.patterns.p1).toMatchObject({ length: 1440, notes: [[0, 960, 62, 90], [480, 100, 64, 80, { p: 1 }], [960, 480, 65, 70]] })
    const lang = lied({ p: P }, spur("a", block("b1", "p", 0, 4000, 700), block("b2", "p", 4000, 1920)))
    const m = releaseParts(lang, ["b1"])
    expect([m.patterns.p1.notes, teile(m)[0].offset, klang(m)]).toEqual([P.notes, 700, klang(lang)])
  })
  it("echte Kopie: eigene Patterns, Geister unter den Kopien bleiben verbunden", () => {
    const s = basis(), n = copyParts(s, ["b1", "b2", "b3"], { ticks: 3840 })
    const neu = [teile(n)[2], teile(n)[3], teile(n, "b")[1]]
    expect(neu.map((p) => [p.pattern_id, p.tick_start])).toEqual([["p1", 3840], ["p2", 5760], ["p1", 3840]])
    expect(["a", "b"].map((t) => hat99(neueNote(n, "p1"), t))).toEqual([1, 1])
    expect(toene(n, "b").slice(4).map((x) => x[1])).toEqual(toene(s, "b").map((x) => x[1]))
    expect([n.patterns.p === P, teile(n)[0] === teile(s)[0], n.tracks[3] === s.tracks[3]]).toEqual([true, true, true])
  })
})

describe("Stumm, Löschen, Aufräumen", () => {
  it("wirkt nur auf die gewählten, ohne Änderung derselbe Song", () => {
    const s = basis(), still = muteParts(s, ["b1", "b3"], true)
    expect([toene(still).length, toene(still, "b").length]).toEqual([2, 0])
    expect(muteParts(still, ["b1"], true)).toBe(still)
    expect(klang(muteParts(still, ["b1", "b3"], false))).toEqual(klang(s))
    const weg = deleteParts(s, ["b1", "b2"])
    expect([teile(weg), weg.patterns === s.patterns, weg.tracks[2] === s.tracks[2]]).toEqual([[], true, true])
    expect(Object.keys(dropUnusedPatterns(weg).patterns)).toEqual(["p"])
    expect(dropUnusedPatterns(s)).toBe(s)
  })
  it("unbekannte Blöcke ändern nichts", () => {
    const s = basis(), f = ["fehlt"]
    for (const n of [moveParts(s, f, { ticks: 5 }), resizeStart(s, f, 5), resizeEnd(s, f, 5), splitParts(s, f, 5), glueParts(s, f), copyParts(s, f, { ticks: 5 }), releaseParts(s, f), muteParts(s, f, true), deleteParts(s, f)]) expect(n).toBe(s)
  })
})

describe("Grenzen", () => {
  const viele = (n: number) => pat(960, Array.from({ length: n }, (_, i): Note => [i % 960, 1, i % 128, 1]))
  it("zu viele Noten oder Blöcke: verständlicher Fehler, Geister-Kopie geht weiter", () => {
    const s = lied({ g: viele(LIMITS.notes - 10) }, spur("a", block("b1", "g", 0, 960)))
    let fehler: unknown
    try { copyParts(s, ["b1"], { ticks: 960 }) } catch (e) { fehler = e }
    expect(fehler).toBeInstanceOf(EditError)
    expect(failureText(fehler, "de", "")).toContain("Mehr als 100.000 Noten")
    expect(failureText(fehler, "en", "")).toContain("more than 100,000 notes")
    expect(teile(copyParts(s, ["b1"], { ticks: 960 }, true))).toHaveLength(2)
    const voll = lied({ q: Q }, spur("a", ...Array.from({ length: LIMITS.parts }, (_, i) => block(`b${i + 1}`, "q", i * 960, 960))))
    expect(() => splitParts(voll, ["b7"], 6 * 960 + 5)).toThrow("2.000 Blöcke")
  })
  it("vor dem Fehler gehen unbenutzte Patterns", () => {
    const s = lied({ alt: viele(60_000), g: viele(40_000) }, spur("a", block("b1", "g", 0, 960)))
    const n = copyParts(s, ["b1"], { ticks: 960 })
    expect(Object.keys(n.patterns)).toEqual(["g", "p1"])
    expect(s.patterns.alt).toBeDefined()
  })
  it("ein langes Pattern bleibt nach vielen Schnitten abspielbar", () => {
    const s = lied({ g: { ...viele(15_000), length: 960 * 200, notes: Array.from({ length: 15_000 }, (_, i): Note => [i * 12, 12, 60, 100]) } }, spur("a", block("b1", "g", 0, 960 * 200)))
    let n = s
    for (let i = 1; i < 200; i++) n = splitParts(n, teile(n).map((p) => p.id), i * 960)
    expect(teile(n)).toHaveLength(200)
    expect(klang(n)).toEqual(klang(s))
    expect(klang(glueParts(n, teile(n).map((p) => p.id)))).toEqual(klang(s))
  })
  it("neue IDs sind eindeutig und kurz, auch neben fremden", () => {
    const s = lied({ ["p".repeat(64)]: Q, p9: Q }, spur("a", block("b".repeat(64), "p9", 0, 960), block("b41", "p".repeat(64), 960, 960)))
    const n = copyParts(s, ["b41", "b".repeat(64)], { ticks: 1920 })
    expect(teile(n).slice(2).map((p) => [p.id, p.pattern_id])).toEqual([["b42", "p10"], ["b43", "p11"]])
  })
})
