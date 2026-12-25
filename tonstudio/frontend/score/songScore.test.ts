import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { Note, Song } from "../types"
import { toSheet, toSong } from "./bars"
import { pageBars, pageRanges } from "./pages"
import { all, child, readXml, textOf, type Node } from "./readXml.test.helper"
import { SMOOTH_GRIDS, type SmoothGrid } from "./smooth"
import { songToScore, type ScoreOptions } from "./songScore"

const spur = (id: string, notes: Note[], more: object = {}, length = 7680) => ({
  muster: { [id]: { name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] } },
  spur: { id, kind: "midi", name: id, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", drums: false }, parts: [{ id: `b${id}`, pattern_id: id, tick_start: 0, length, offset: 0, mute: false }], ...more },
})
const lied = (spuren: ReturnType<typeof spur>[], more: object = {}) => ({
  id: "s", title: "Lied", key: null, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: Object.assign({}, ...spuren.map((x) => x.muster)), tracks: spuren.map((x) => x.spur), ...more,
}) as unknown as Song
const blatt = (song: Song, o: Partial<ScoreOptions> = {}) => { const score = songToScore(song, { trackId: null, grid: null, ...o })!; return { ...score, root: readXml(score.xml) } }
const TROMMEL = { instrument: { soundfont: "builtin", drums: true } }

/** Prüft jeden Takt: Alle Stimmen füllen ihn genau, `backup` führt an den Taktstrich zurück. */
function pruefe(root: Node, laengen: number[]) {
  for (const part of all(root, "part")) {
    expect(part.children.map((m) => m.attributes.number)).toEqual(laengen.map((_, i) => `${i + 1}`))
    part.children.forEach((measure, i) => {
      const stimmen = new Map<string, number>()
      let at = 0
      for (const x of measure.children) {
        const dauer = Number(textOf(x, "duration"))
        if (x.name === "backup") { expect([at, dauer]).toEqual([laengen[i], laengen[i]]); at = 0 }
        if (x.name !== "note" || child(x, "chord")) continue
        expect(dauer).toBeGreaterThan(0); at += dauer
        const stimme = textOf(x, "voice"); stimmen.set(stimme, (stimmen.get(stimme) ?? 0) + dauer)
        const bogen = all(x, "tied").map((n) => n.attributes.type); expect(all(x, "tie").map((n) => n.attributes.type)).toEqual(bogen)
      }
      expect([...stimmen.values()].every((sum) => sum === laengen[i]) && at === laengen[i]).toBe(true)
    })
  }
}

describe("MusicXML", () => {
  it("Takte, Taktwechsel, Tonart, Schlüssel, Marken, Akkorde, Tempo", () => {
    const song = lied([spur("Klavier", [[0, 960, 48, 90], [0, 480, 73, 90], [1440, 960, 76, 90]], {}, 3360)], {
      key: "D major", signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 1920, num: 3, den: 4 }], sections: [{ id: "a", name: "", kind: "verse", tick_start: 1920, tick_end: 3360, lyrics_section: null }],
      chords: [{ tick: 0, name: "D" }, { tick: 960, name: "F#m7/C#" }, { tick: 1920, name: "N.C." }, { tick: 2400, name: "Dadd9" }], tempo_map: [{ tick: 0, bpm: 90 }, { tick: 10, bpm: 90.2 }, { tick: 1920, bpm: 120 }],
    })
    const { root, bars, tonalityFrom } = blatt(song, { sectionName: (s) => `Teil ${s.kind}` }), [eins, zwei] = all(root, "measure")
    pruefe(root, [1920, 1440]); expect([root.name, root.attributes.version, tonalityFrom, bars.map((b) => b.start)]).toEqual(["score-partwise", "4.0", "song", [0, 1920]])
    expect([textOf(all(eins, "key")[0], "fifths"), all(eins, "clef").map((c) => textOf(c, "sign")), all(root, "time").map((t) => `${textOf(t, "beats")}/${textOf(t, "beat-type")}`)]).toEqual(["2", ["G", "F"], ["4/4", "3/4"]])
    expect(all(root, "harmony").map((h) => `${all(h, "root-step")[0].text}${all(h, "root-alter")[0]?.text ?? ""} ${textOf(h, "kind")} ${all(h, "bass-step")[0]?.text ?? "-"}`)).toEqual(["D major -", "F1 minor-seventh C", "C none -"])
    expect([all(zwei, "rehearsal")[0].text, all(zwei, "words")[0].text, all(root, "per-minute").map((n) => n.text), all(eins, "alter").map((n) => n.text)]).toEqual(["Teil verse", "Dadd9", ["90", "120"], ["1"]])
    expect(all(root, "tied").map((n) => n.attributes.type)).toEqual(["start", "stop"])
  })
  it("Triolen mit Klammer", () => {
    const { root } = blatt(lied([spur("a", [[0, 160, 60, 90], [160, 160, 62, 90], [320, 160, 64, 90]], {}, 1920)]))
    pruefe(root, [1920]); const drei = all(root, "note").filter((n) => child(n, "time-modification"))
    expect(drei.map((n) => [textOf(n, "duration"), textOf(n, "type"), all(n, "tuplet")[0]?.attributes.type])).toEqual([["160", "eighth", "start"], ["160", "eighth", undefined], ["160", "eighth", "stop"]])
  })
  it("Schlagzeug auf einem System, ohne Bögen und Tonhöhen", () => {
    const { root } = blatt(lied([spur("d", [[0, 10, 36, 90], [0, 3000, 42, 90], [0, 10, 35, 90], [240, 10, 42, 90], [480, 10, 38, 90], [480, 10, 76, 90]], TROMMEL)]))
    pruefe(root, [1920, 1920, 1920, 1920]); expect([all(root, "pitch").length, all(root, "tie").length, all(root, "clef").map((c) => textOf(c, "sign")), all(root, "key").length]).toEqual([0, 0, ["percussion"], 0])
    expect(all(root, "note").filter((n) => child(n, "unpitched")).map((n) => all(n, "display-step")[0].text + textOf(n, "notehead"))).toEqual(["Gx", "Gx", "Ediamond", "F", "C"])
    expect(all(root, "note").filter((n) => child(n, "unpitched")).map((n) => textOf(n, "stem"))).toEqual(["up", "up", "up", "down", "down"])
  })
  it("fremde Namen bleiben Text", () => {
    const boese = `<script>alert("1")</script>&amp;]]>\u0000\u202e\ud800\uffff 'ä' 🎵`
    const { root } = blatt(lied([spur("a", [[0, 480, 60, 90]], { name: boese })], { title: boese, chords: [{ tick: 0, name: boese }], sections: [{ id: "a", name: boese, kind: "verse", tick_start: 0, tick_end: 480, lyrics_section: null }] }))
    const soll = `<script>alert("1")</script>&amp;]]> 'ä' 🎵`
    expect([textOf(child(root, "work")!, "work-title"), all(root, "part-name")[0].text, all(root, "rehearsal")[0].text, all(root, "words")[0].text]).toEqual([soll, soll, soll, soll])
  })
  it("eine Spur, die Partitur, leere und fehlende Spuren, stumme Blöcke", () => {
    const song = lied([spur("a", [[0, 480, 60, 90]]), spur("leer", []), spur("d", [[0, 10, 36, 90]], TROMMEL)])
    expect([blatt(song).trackIds, blatt(song, { trackId: "d" }).trackIds, blatt(song, { trackId: "leer" }).notes, songToScore(song, { trackId: "x", grid: null }), songToScore(lied([]), { trackId: null, grid: null })]).toEqual([["a", "d"], ["d"], 0, null, null])
    expect([blatt(song, { trackId: "leer" }).bars.length, blatt(song).tonalityFrom, blatt(song, { tonality: { fifths: 3, minor: false } }).tonality.fifths]).toEqual([4, "guessed", 3])
  })
  it("Taktstellen führen hin und zurück", () => {
    const { bars } = blatt(lied([spur("a", [[0, 480, 60, 90]])], { signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 2503, num: 3, den: 4 }] }))
    expect([0, 1919, 2400, 2503, 3000].map((t) => toSong(bars, toSheet(bars, t)))).toEqual([0, 1919, 2400, 2503, 3000]); expect(toSong(bars, toSheet(bars, 2490))).toBe(2503)
  })
})

/** Friert alles ein: Jede Änderung am Song würfe einen Fehler. */
const fest = <T,>(x: T): T => { if (typeof x === "object" && x !== null && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(fest) } return x }
const zufall = (seed: number, count: number, spuren = 3, laenge = 23_040) => {
  const r = seededRandom(seed), schritt = [1, 60, 80, 120, 240][seed % 5]
  return lied(Array.from({ length: spuren }, (_, t) => spur(`t${t}`, Array.from({ length: count }, (): Note => [Math.floor((r() * laenge) / schritt) * schritt % laenge, 1 + Math.floor(r() * 1500), 30 + Math.floor(r() * 60), 90]), t === 2 ? TROMMEL : { transpose: t * 5 }, laenge)), {
    key: [null, "Eb minor", "A major", "F major"][seed % 4], signature_map: [{ tick: 0, num: [4, 3, 6, 7, 5][seed % 5], den: [4, 4, 8, 8, 4][seed % 5] }, { tick: 3000 + Math.floor(r() * 9000), num: 3, den: 4 }],
    chords: Array.from({ length: 9 }, () => ({ tick: Math.floor(r() * laenge), name: "Am7" })).sort((a, b) => a.tick - b.tick),
  })
}
const raster = [null, ...Object.keys(SMOOTH_GRIDS)] as (SmoothGrid | null)[]

// In vier Teilen: Auf einem langsamen Rechner dauern alle 120 zusammen länger, als ein Test darf.
it.each([1, 31, 61, 91])("Zufall: 30 Songs ab Startwert %i mit allen Rastern sind wohlgeformt, jeder Takt ist voll", (first) => {
  for (let seed = first; seed < first + 30; seed++) { const { root, bars } = blatt(zufall(seed, 50), { grid: raster[seed % raster.length] }); pruefe(root, bars.map((b) => b.length)) }
})
it("N2: Glätten ändert nur das Blatt, Song und Patterns bleiben dieselben und unverändert", () => {
  const song = zufall(5, 80), davor = JSON.stringify(song), { patterns, tracks } = song, noten = Object.values(patterns).map((p) => p.notes)
  fest(song)
  const blaetter = raster.map((grid) => songToScore(song, { trackId: null, grid })!.xml)
  expect(new Set(blaetter).size).toBe(raster.length); expect(JSON.stringify(song)).toBe(davor)
  expect([song.patterns === patterns, song.tracks === tracks, Object.values(song.patterns).every((p, i) => p.notes === noten[i])]).toEqual([true, true, true])
})
it("Blätter: zusammen genau der ganze Song, jedes für sich vollständig, die Taktart nur beim Wechsel sichtbar", () => {
  const score = songToScore(zufall(4, 60), { trackId: null, grid: null })!, ohne = (m: Node) => JSON.stringify(m.children.filter((c) => c.name !== "attributes"))
  const ganz = all(readXml(score.xml), "part"), size = pageBars(score.weights), blaetter = pageRanges(score.bars.length, size).map(({ from, to }) => all(readXml(score.write(from, to)), "part"))
  expect(blaetter.length).toBeGreaterThan(1)
  ganz.forEach((part, p) => {
    const takte = blaetter.flatMap((b) => b[p].children); expect(takte.map((m) => m.attributes.number)).toEqual(part.children.map((m) => m.attributes.number)); expect(takte.map(ohne)).toEqual(part.children.map(ohne))
    for (const b of blaetter) expect([all(b[p].children[0], "divisions").length, all(b[p].children[0], "clef").length > 0]).toEqual([1, true])
    const zeigt = (m: Node[]) => m.flatMap((x) => all(x, "time")).filter((x) => x.attributes["print-object"] !== "no").length; expect(zeigt(takte)).toBe(zeigt(part.children))
  })
})
it("Größe der Blätter: feste Stufen, bleibt bei kleinen Änderungen", () => {
  expect([pageBars(Array(100).fill(4)), pageBars(Array(100).fill(90)), pageBars(Array(100).fill(9999)), pageBars([])]).toEqual([32, 4, 2, 32])
  expect([pageBars(Array(100).fill(18), 32), pageBars(Array(100).fill(90), 32), pageBars(Array(100).fill(2), 4)]).toEqual([32, 4, 4])
  expect(pageRanges(5, 2)).toEqual([{ from: 0, to: 2 }, { from: 2, to: 4 }, { from: 4, to: 5 }])
})
it("große Songs bleiben schnell", () => {
  const zeiten = [5000, 20_000].map((n) => { const song = zufall(3, n / 4, 4, 1920 * 120), von = performance.now(), { notes, xml } = songToScore(song, { trackId: null, grid: "1/16" })!; return { gewollt: n, notes, ms: Math.round(performance.now() - von), kb: Math.round(xml.length / 1024) } })
  console.info("ZEIT", JSON.stringify(zeiten)); expect(zeiten[1].ms).toBeLessThan(3000)
})
