// Songablauf ändern. Verglichen werden die Ereignislisten des Klangmotors, nicht die Felder.
import { describe, expect, it } from "vitest"
import { beatsBetween } from "../core/meter"
import { Budget, placeTrack } from "../core/place"
import { tempoClock } from "../core/time"
import { SongEventCache } from "../engine/songEvents"
import type { AudioTrack, Clip, MidiEvent, MidiTrack, Note, Part, Pattern, Section, Song, Track } from "../types"
import { flattenSong } from "../core/flatten"
import { LIMITS, MAX_TICK } from "./limits"
import { splitParts } from "./parts"
import { addSection, deleteSection, duplicateSection, moveSection, removeSectionMarker, renameSection, resizeSection, setSectionKind } from "./sections"
import { isStateId } from "./seamState"
import { synthStates } from "./synthState.test.helper"

const T = 1920
const pat = (length: number, notes: Note[], events: MidiEvent[] = []): Pattern =>
  ({ name: "P", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
const block = (id: string, pattern_id: string, tick_start: number, length: number, offset = 0): Part =>
  ({ id, pattern_id, tick_start, length, offset, mute: false })
const clip = (id: string, t_start: number, dauer: number, src_start = 0): Clip =>
  ({ id, source_rel: "a.wav", t_start, src_start, src_end: src_start + dauer, gain_db: 0, fade_in: 0.1, fade_out: 0.2 })
const midi = (id: string, ...parts: Part[]) => ({ id, kind: "midi", name: id, transpose: 0, velocity_offset: 0, delay_ms: 0, parts, automation: [], instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" } }) as unknown as MidiTrack
const audio = (id: string, ...clips: Clip[]) => ({ id, kind: "audio", name: id, clips, automation: [] }) as unknown as AudioTrack
const teil = (id: string, tick_start: number, tick_end: number): Section => ({ id, name: id.toUpperCase(), kind: "verse", tick_start, tick_end, lyrics_section: null })
const lied = (felder: Partial<Song>): Song => ({
  title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  chords: [], sections: [], patterns: {}, tracks: [], lyrics: { ref: null }, score: { ref: null }, ...felder,
}) as Song

/** Eine Note ragt über das Pattern hinaus, Regler liegen dazwischen. */
const P = pat(T, [[0, 400, 60, 100], [480, 960, 62, 90], [960, 100, 64, 80], [1440, 480, 65, 70]], [[0, "cc", 7, 90], [960, "bend", 9000]])
const Q = pat(700, [[0, 300, 40, 100], [350, 350, 41, 90]])

const r6 = (x: number) => Math.round(x * 1e5) / 1e5 || 0
/** Ereignislisten des Klangmotors. Der Tick im Ereignis zählt ab Pattern-Anfang und klingt nicht, es gilt `time`. */
const klang = (s: Song) => new SongEventCache().read(s).tracks.map((t) => [t.trackId, t.events
  .map((e) => (e.type === "event" ? [r6(e.time), "event", ...e.event.slice(1)] : [r6(e.time), e.type, e.pitch, e.type === "on" ? e.velocity : 0]))
  .map((e) => JSON.stringify(e)).sort()])
/** Was aus Audiospuren klingt: nahtlose Clips derselben Quelle zählen als einer. */
const audioKlang = (s: Song) => s.tracks.flatMap((t) => (t.kind === "audio" ? [[...t.clips].sort((a, b) => a.t_start - b.t_start)
  .map((c) => [c.t_start, c.src_start, c.src_end, c.fade_in, c.fade_out].map(r6))] : []))
const gilt = <X extends { tick: number }>(liste: X[], tick: number) => liste.findLast((p) => p.tick <= tick)
const akkord = (s: Song, tick: number) => (gilt(s.chords, tick)?.name ?? "N.C.")
const bpm = (s: Song, tick: number) => gilt(s.tempo_map, tick)!.bpm
const parts = (s: Song, id = "a") => (s.tracks.find((t) => t.id === id) as MidiTrack).parts
const clips = (s: Song, id = "x") => (s.tracks.find((t) => t.id === id) as AudioTrack).clips
const ablauf = (s: Song) => s.sections.map((x) => [x.name, x.tick_start, x.tick_end])
const takte = (s: Song, bis: number) => beatsBetween(s.signature_map, 0, bis).filter((b) => b.accent).map((b) => b.tick)

/** Verschiebt und schiebt an die alte Stelle zurück. */
function hinUndZurueck(s: Song, id: string, to: number): { hin: Song; zurueck: Song } {
  const vorher = s.sections.find((x) => x.id === id)!
  const hin = moveSection(s, id, to)
  const jetzt = hin.sections.find((x) => x.id === id)!
  return { hin, zurueck: moveSection(hin, id, jetzt.tick_start > vorher.tick_start ? vorher.tick_start : vorher.tick_end) }
}
function gleicherSong(a: Song, b: Song, bis: number): void {
  expect(klang(a)).toEqual(klang(b))
  expect(audioKlang(a)).toEqual(audioKlang(b))
  expect(ablauf(a)).toEqual(ablauf(b))
  expect(takte(a, bis)).toEqual(takte(b, bis))
  for (let t = 0; t < bis; t += 240) expect([t, akkord(a, t), bpm(a, t)]).toEqual([t, akkord(b, t), bpm(b, t)])
}

/** A (1 Takt), B (2 Takte, eigenes Tempo ab Mitte), C (1 Takt); ein Block läuft über alles. */
const basis = () => lied({
  sections: [teil("a", 0, T), teil("b", T, 3 * T), teil("c", 3 * T, 4 * T)],
  tempo_map: [{ tick: 0, bpm: 120 }, { tick: 2 * T, bpm: 60 }, { tick: 3 * T, bpm: 100 }],
  chords: [{ tick: 0, name: "C" }, { tick: T, name: "G" }, { tick: 3 * T, name: "F" }],
  patterns: { p: P, q: Q },
  tracks: [midi("a", block("b1", "p", 0, 5 * T)), midi("b", block("b2", "q", 500, 6000, 130)), midi("c", block("b3", "p", T, T), block("b4", "p", 2 * T, T)), audio("x", clip("c1", 1, 7, 3))],
})

describe("Abschnitt verschieben", () => {
  it("nimmt Noten, Akkorde und Tempo mit, dahinter gilt wieder das alte", () => {
    const n = moveSection(basis(), "b", 4 * T)
    expect(ablauf(n)).toEqual([["A", 0, T], ["C", T, 2 * T], ["B", 2 * T, 4 * T]])
    expect([0, T, 2 * T, 3 * T, 4 * T].map((t) => [akkord(n, t), bpm(n, t)]))
      .toEqual([["C", 120], ["F", 100], ["G", 120], ["G", 60], ["F", 100]])
    expect(parts(n, "c").map((p) => [p.id, p.pattern_id, p.tick_start])).toEqual([["b3", "p", 2 * T], ["b4", "p", 3 * T]])
  })
  it.each([["a", 3 * T], ["a", 4 * T], ["b", 0], ["b", 4 * T], ["c", 0], ["c", T]])("%s nach %i und zurück klingt wie vorher", (id, to) => {
    const s = basis(), { hin, zurueck } = hinUndZurueck(s, id, to)
    expect(klang(hin)).not.toEqual(klang(s))
    gleicherSong(zurueck, s, 6 * T)
    expect(parts(zurueck)).toEqual(parts(s))
  })
  it("Taktwechsel wandern mit, die Taktstriche der anderen bleiben an ihren Noten", () => {
    const s = lied({ sections: [teil("a", 0, T), teil("b", T, T + 2880), teil("c", T + 2880, 3 * T + 2880)],
      signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: T, num: 3, den: 4 }, { tick: T + 2880, num: 4, den: 4 }] })
    const { hin, zurueck } = hinUndZurueck(s, "b", 0)
    expect(takte(hin, 5000 + T)).toEqual([0, 1440, 2880, 2880 + T, 2880 + 2 * T])
    expect(hin.time_signature).toBe("3/4")
    gleicherSong(zurueck, s, 6 * T)
    expect(zurueck.signature_map).toEqual(s.signature_map)
  })
  it("Lücken bleiben, mitten im anderen Abschnitt gilt die nähere Grenze", () => {
    const s = { ...basis(), sections: [teil("a", 0, T), teil("b", 1.5 * T, 2.5 * T), teil("c", 3 * T, 4 * T)] }
    expect(ablauf(moveSection(s, "a", 3 * T + 100))).toEqual([["B", 0.5 * T, 1.5 * T], ["A", 2 * T, 3 * T], ["C", 3 * T, 4 * T]])
    expect(moveSection(s, "a", 3 * T + 100)).toEqual(moveSection(s, "a", 3 * T))
    gleicherSong(hinUndZurueck(s, "a", 2.75 * T).zurueck, s, 6 * T)
  })
  it("eigene Schnitte des Nutzers wachsen nicht zu", () => {
    const s = splitParts(basis(), ["b1"], T)
    expect(parts(hinUndZurueck(s, "b", 4 * T).zurueck)).toEqual(parts(s))
  })
  it("ohne Wirkung derselbe Song, unberührte Spuren dieselben Objekte", () => {
    const s = basis()
    for (const n of [moveSection(s, "b", T), moveSection(s, "b", 2 * T), moveSection(s, "b", 3 * T), moveSection(s, "b", NaN), moveSection(s, "fehlt", 0)]) expect(n).toBe(s)
    const m = { ...s, tracks: [...s.tracks, midi("vorn", block("b9", "q", 0, 700))] }
    const n = moveSection(m, "b", 4 * T)
    expect(n.tracks[4]).toBe(m.tracks[4])
    expect(n.patterns).toBe(m.patterns)
  })
})

describe("Audio-Clips", () => {
  it("werden mit dem Tempo ihrer Stelle umgerechnet und geschnitten", () => {
    // A: 0–2 s, B: 2–4 s bei 120 und 4–8 s bei 60, C: ab 8 s bei 100
    const n = moveSection({ ...basis(), tracks: [audio("x", clip("c1", 1, 2, 5), clip("c2", 8.5, 0.5))] }, "b", 0)
    expect(audioKlang(n)).toEqual([[[0, 6, 7, 0, 0.2], [7, 5, 6, 0.1, 0], [8.5, 0, 0.5, 0.1, 0.2]]])
  })
})

describe("Verdoppeln und Löschen", () => {
  it("die Kopie klingt gleich, benutzt dieselben Patterns, dahinter geht es weiter wie vorher", () => {
    const s = basis(), n = duplicateSection(s, "b")
    expect(ablauf(n)).toEqual([["A", 0, T], ["B", T, 3 * T], ["B", 3 * T, 5 * T], ["C", 5 * T, 6 * T]])
    expect(new Set(n.sections.map((x) => x.id)).size).toBe(4)
    expect([n.patterns.p === s.patterns.p, n.patterns.q === s.patterns.q]).toEqual([true, true])
    expect(parts(n, "c").filter((p) => !isStateId(p.id)).map((p) => [p.pattern_id, p.tick_start]).sort((x, y) => +x[1] - +y[1])).toEqual([1, 2, 3, 4].map((t) => ["p", t * T]))
    expect([3 * T, 4 * T, 5 * T].map((t) => [akkord(n, t), bpm(n, t)])).toEqual([["G", 120], ["G", 60], ["F", 100]])
    const ids = n.tracks.flatMap((t: Track) => (t.kind === "midi" ? t.parts : t.clips).map((x) => x.id))
    expect(new Set(ids).size).toBe(ids.length)
  })
  it("die Kopie wieder löschen ergibt den alten Song", () => {
    const s = basis(), n = duplicateSection(s, "b")
    gleicherSong(deleteSection(n, n.sections[2].id), s, 6 * T)
  })
  it("Löschen schließt die Zeit, auch am Songanfang", () => {
    const s = basis(), n = deleteSection(s, "b"), v = deleteSection(s, "a")
    expect(ablauf(n)).toEqual([["A", 0, T], ["C", T, 2 * T]])
    expect([akkord(n, T), bpm(n, T), parts(n, "c")]).toEqual(["F", 100, []])
    expect([v.bpm, akkord(v, 0), v.tempo_map[0].tick]).toEqual([120, "G", 0])
    const w = deleteSection(moveSection(s, "c", 0), "c")
    expect(ablauf(w)).toEqual([["A", 0, T], ["B", T, 3 * T]])
  })
  it("nur die Markierung löschen lässt den Inhalt stehen", () => {
    const s = basis(), n = removeSectionMarker(s, "b")
    expect(ablauf(n)).toEqual([["A", 0, T], ["C", 3 * T, 4 * T]])
    expect([n.tracks === s.tracks, n.tempo_map === s.tempo_map, removeSectionMarker(s, "fehlt") === s]).toEqual([true, true, true])
  })
  it("ohne Akkord bleibt ohne Akkord, Liedtext wandert mit, Angaben zur Datei bleiben", () => {
    const s = { ...basis(), chords: [{ tick: T, name: "G" }], score: { ref: null, texts: [[0, "text", "@T Titel"], [0, "name", "Spur"], [10, "lyric", "la"], [T, "lyric", "lo"]] } } as Song
    const n = moveSection(s, "a", 3 * T)
    expect([0, 2 * T, 3 * T].map((t) => akkord(n, t))).toEqual(["G", "N.C.", "G"])
    expect(n.score.texts).toEqual([[0, "text", "@T Titel"], [0, "name", "Spur"], [0, "lyric", "lo"], [2 * T + 10, "lyric", "la"]])
    const zurueck = hinUndZurueck(s, "a", 3 * T).zurueck
    expect([zurueck.score.texts, zurueck.chords]).toEqual([s.score.texts, s.chords])
  })
})

describe("Markierungen", () => {
  const leer = lied({})
  it("anlegen, teilt einen vorhandenen, ungültige Grenzen ändern nichts", () => {
    const s = addSection(addSection(leer, { tick_start: 0, tick_end: 4 * T, name: "A" }), { tick_start: T, tick_end: 2 * T, name: "😀".repeat(90), kind: "solo" })
    expect(s.sections.map((x) => [x.id, x.kind, x.tick_start, x.tick_end])).toEqual([["s1", "other", 0, T], ["s2", "solo", T, 2 * T], ["s3", "other", 2 * T, 4 * T]])
    expect([...s.sections[1].name]).toHaveLength(80)
    expect(addSection(leer, { tick_start: 5, tick_end: 5 })).toBe(leer)
    expect(addSection(leer, { tick_start: NaN, tick_end: NaN })).toBe(leer)
  })
  it("umbenennen, Art, Grenzen; Nachbarn weichen, der Inhalt bleibt", () => {
    const s = basis()
    expect(renameSection(s, "a", "Neu").sections[0].name).toBe("Neu")
    expect(setSectionKind(s, "a", "intro").sections[0].kind).toBe("intro")
    const n = resizeSection(s, "a", { tick_end: 2 * T })
    expect(ablauf(n)).toEqual([["A", 0, 2 * T], ["B", 2 * T, 3 * T], ["C", 3 * T, 4 * T]])
    expect(n.tracks).toBe(s.tracks)
    expect(ablauf(resizeSection(s, "a", { tick_end: 3 * T })).map((x) => x[0])).toEqual(["A", "C"])
    for (const m of [renameSection(s, "a", "A"), setSectionKind(s, "a", "verse"), resizeSection(s, "a", { tick_end: 0 }), resizeSection(s, "a", {}), resizeSection(s, "fehlt", { tick_end: 9 })]) expect(m).toBe(s)
  })
})

describe("Grenzen", () => {
  it("Fehler vor der Änderung, der Song bleibt", () => {
    const viele = lied({ sections: Array.from({ length: LIMITS.sections }, (_, i) => teil(`s${i + 1}`, i * T, (i + 1) * T)) })
    expect(() => duplicateSection(viele, "s5")).toThrow("200 Abschnitte")
    expect(() => addSection(viele, { tick_start: 300 * T, tick_end: 301 * T })).toThrow("200 Abschnitte")
    const lang = lied({ sections: [teil("a", 0, T), teil("b", MAX_TICK - T, MAX_TICK)] })
    expect(() => duplicateSection(lang, "a")).toThrow("So lang")
    const voll = lied({ sections: [teil("a", 0, T)], patterns: { q: Q }, tracks: [midi("a", ...Array.from({ length: LIMITS.parts }, (_, i) => block(`b${i}`, "q", 0, 100)))] })
    expect(() => duplicateSection(voll, "a")).toThrow("2.000 Blöcke")
    const text = lied({ sections: [teil("a", 0, T)], score: { ref: null, texts: Array.from({ length: 2500 }, () => [0, "lyric", "x".repeat(1000)]) } })
    expect(() => duplicateSection(text, "a")).toThrow("zu groß")
  })
})

describe("Zufall mit festem Startwert", () => {
  function wuerfel(seed: number) {
    let a = seed
    return (bis: number) => {          // mulberry32
      a = (a + 0x6d2b79f5) | 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) % bis
    }
  }
  /** Regler, Bank, Programm, Tonhöhenrad, RPN und „Regler zurücksetzen“ bunt gemischt, oft am Pattern-Anfang */
  function regler(w: (bis: number) => number, length: number): MidiEvent[] {
    return Array.from({ length: w(5) }, () => (w(2) ? 0 : w(length))).sort((a, b) => a - b).flatMap((t): MidiEvent[] => [
      [[t, "cc", [1, 7, 10, 11, 64, 74, 91][w(7)], w(128)]], [[t, "bend", w(16384)]], [[t, "pressure", w(128)]],
      [[t, "cc", 0, w(3)], [t, "program", w(128)]], [[t, "program", w(128)]], [[t, "cc", 121, 0]], [[t, "cc", 0, w(3)]],
      [[t, "cc", 101, 0], [t, "cc", 100, w(3)], [t, "cc", 6, 60 + w(8)], ...(w(2) ? [[t, "cc", 38, w(100)] as MidiEvent] : [])],
      [[t, "cc", 99, 1], [t, "cc", 98, [8, 32, 102][w(3)]], [t, "cc", 6, 1 + w(127)]],
      [[t, "cc", 99, 24 + 2 * w(2)], [t, "cc", 98, 36], [t, "cc", 6, w(128)]],
    ][w(10)] as MidiEvent[])
  }
  function zufallslied(w: (bis: number) => number): Song {
    const punkte = <X,>(n: number, wert: () => X) => [...new Set([0, ...Array.from({ length: n }, () => w(80) * 120)])].sort((a, b) => a - b).map((tick) => ({ tick, ...wert() }))
    const patterns = Object.fromEntries([0, 1, 2].map((i) => {
      const length = 300 + w(2000)
      return [`p${i}`, pat(length, Array.from({ length: 1 + w(6) }, (): Note => [w(length), 1 + w(900), 60 + w(8), 1 + w(127)]), regler(w, length))]
    }))
    let nr = 0
    const spur = (id: string) => {
      let tick = w(1000)
      return midi(id, ...Array.from({ length: 1 + w(4) }, () => {
        const b = block(`b${++nr}`, `p${w(3)}`, tick, 200 + w(4000), w(3) * 111)
        tick += b.length + w(2) * w(900)
        return b
      }))
    }
    let ende = w(2) * w(900)
    const sections = Array.from({ length: 2 + w(5) }, (_, i) => {
      const s = teil(`s${i + 1}`, ende, ende + 200 + w(2500))
      ende = s.tick_end + w(2) * w(700)
      return s
    })
    const tempo_map = punkte(w(5), () => ({ bpm: 50 + w(150) }))
    return lied({ sections, patterns, tempo_map, bpm: tempo_map[0].bpm, signature_map: punkte(w(4), () => ({ num: 2 + w(5), den: [4, 8][w(2)] })),
      chords: punkte(w(5), () => ({ name: "CDEFG"[w(5)] })), tracks: [spur("a"), spur("b"), audio("x", clip("c1", w(30) / 10, 1 + w(60) / 10, 2))] })
  }
  type Stueck = { from: number; to: number; at: number }
  /** Unabhängig gerechnet: Jede Note, die in einem Stück beginnt, beginnt danach an der entsprechenden neuen Stelle. */
  function pruefe(s: Song, n: Song, stuecke: Stueck[]): void {
    const einsaetze = (x: Song, id: string, um: Stueck[]) => {
      const track = x.tracks.find((t) => t.id === id) as MidiTrack
      const placed = placeTrack(x.patterns, { ...track, parts: track.parts.filter((p) => !isStateId(p.id)) }, new Budget())
      const neu = (tick: number) => um.filter((p) => tick >= p.from && tick < p.to).map((p) => tick - p.from + p.at)
      return [...placed.notes.flatMap((e) => neu(e.start).map((t) => `${t} ${e.pitch} ${e.velocity}`)),
        ...placed.events.flatMap((e) => neu(e.tick).map((t) => `${t} ${e.event.slice(1)}`))].sort()
    }
    const alles = [{ from: 0, to: Infinity, at: 0 }]
    for (const id of ["a", "b"]) expect(einsaetze(n, id, alles)).toEqual(einsaetze(s, id, stuecke))
    for (const id of ["a", "b"]) {
      const ende = Math.max(0, ...parts(n, id).map((p) => p.tick_start + p.length))
      const stand = (x: Song, ticks: number[]) => synthStates(x.tracks.find((t) => t.id === id) as MidiTrack,
        flattenSong({ ...x, tempo_map: [{ tick: 0, bpm: 125 }] }).find((t) => t.trackId === id)!.events, ticks.map((t) => t / 1000 + 1e-7))
      for (const p of stuecke) {
        const stellen = [0, 1, 50, 333, 700, 1234, 2500, 6000].filter((t) => p.from + t < p.to && p.at + t < ende)
        // Stille Stellen zählen nicht: Es gilt, was beim nächsten Block ankommt.
          .filter((t) => parts(n, id).some((b) => b.tick_start <= p.at + t && p.at + t < b.tick_start + b.length))
        const [ist, soll] = [stand(n, stellen.map((t) => p.at + t)), stand(s, stellen.map((t) => p.from + t))]
        stellen.forEach((t, i) => { if (ist[i] !== soll[i]) throw new Error(`Spur ${id}, Stück ${p.from}→${p.at}, Tick +${t}:\n${ist[i]}\n${soll[i]}`) })
      }
    }
    const [alt, neu] = [tempoClock(s.tempo_map), tempoClock(n.tempo_map)]
    const quelle = (x: Song, sek: number) => clips(x).filter((c) => c.t_start <= sek && sek < c.t_start + c.src_end - c.src_start).map((c) => c.src_start + sek - c.t_start)
    /** Zählzeiten ab dem ersten Taktstrich nach `von`. Davor steht höchstens ein angeschnittener Takt. */
    const striche = (x: Song, von: number, bis: number) => {
      const beats = beatsBetween(x.signature_map, von + 1, bis).map((b) => [b.tick - von, b.accent])
      return beats.slice(beats.some((b) => b[1]) ? beats.findIndex((b) => b[1]) : beats.length)
    }
    for (const p of stuecke) {
      const bis = Math.min(p.to, p.from + 6000)
      expect(striche(n, p.at, p.at + bis - p.from)).toEqual(striche(s, p.from, bis))
      for (let t = p.from + 7; t < bis; t += 97) {
        expect([bpm(n, t - p.from + p.at), akkord(n, t - p.from + p.at)]).toEqual([bpm(s, t), akkord(s, t)])
        const soll = quelle(s, alt.toSeconds(t))
        const ist = quelle(n, neu.toSeconds(t - p.from + p.at))
        expect(ist).toHaveLength(soll.length)
        ist.forEach((sek, i) => expect(sek).toBeCloseTo(soll[i], 6))
      }
    }
  }
  it("300 Songs: verschieben, zurück, verdoppeln, löschen", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const w = wuerfel(seed), s = zufallslied(w)
      const x = s.sections[w(s.sections.length)], y = s.sections[w(s.sections.length)]
      const [a, e] = [x.tick_start, x.tick_end], l = e - a
      try {
        const { hin, zurueck } = hinUndZurueck(s, x.id, y.tick_start)
        if (y.tick_start < a) pruefe(s, hin, [{ from: 0, to: y.tick_start, at: 0 }, { from: a, to: e, at: y.tick_start }, { from: y.tick_start, to: a, at: y.tick_start + l }, { from: e, to: Infinity, at: e }])
        if (y.tick_start > e) pruefe(s, hin, [{ from: 0, to: a, at: 0 }, { from: e, to: y.tick_start, at: a }, { from: a, to: e, at: y.tick_start - l }, { from: y.tick_start, to: Infinity, at: y.tick_start }])
        gleicherSong(zurueck, s, 12_000)
        expect(Object.keys(zurueck.patterns)).toEqual(Object.keys(s.patterns))
        const ids = duplicateSection(hin, x.id).tracks.flatMap((t) => (t.kind === "midi" ? t.parts : t.clips).map((i) => i.id))
        expect(new Set(ids).size).toBe(ids.length)
        pruefe(s, duplicateSection(s, x.id), [{ from: 0, to: e, at: 0 }, { from: a, to: Infinity, at: e }])
        pruefe(s, deleteSection(s, x.id), [{ from: 0, to: a, at: 0 }, { from: e, to: Infinity, at: a }])
      } catch (fehler) {
        throw new Error(`Startwert ${seed}: ${(fehler as Error).message}`)
      }
    }
  }, 30_000)          // rechnet rund 3 s, auf langsamen Rechnern der CI deutlich länger
})
