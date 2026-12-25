import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { linkLyrics, suggestLinks } from "../edit/lyricsLinks"
import type { Section, Song } from "../types"
import { insertMarker, joinLyrics, kindOfName, markerName, MAX_MARK, nextVerse, numberOfName, singsLyrics, splitLyrics } from "./lyrics"
import { seededRandom } from "./random"

const TEXT = "Titel\n\n[Verse 1]\nÜber den Dächern\n(ooh)\n\n[Chorus]\nHallo\n[Verse 2]\n[Chorus]\n"

describe("zerlegen und zusammensetzen", () => {
  it("findet dieselben Marken wie der Server (backend/lyric_marks.py)", () => {
    const faelle = JSON.parse(readFileSync(join(__dirname, "../../tests/lyric_marks.json"), "utf8")) as { text: string; marks: Record<string, string> }[]
    expect(faelle.length).toBeGreaterThan(5)
    for (const { text, marks } of faelle) expect(splitLyrics(text).flatMap(({ mark, name }) => (mark === null ? [] : [[mark, name]]))).toEqual(Object.entries(marks))
  })
  it("tausende gleiche Marken halten die Seite nicht auf", () => {
    const start = performance.now(), found = splitLyrics(Array(25_000).fill("[a]").join("\n"))
    expect([found.length, new Set(found.map((x) => x.mark)).size, found.at(-1)!.mark]).toEqual([25_000, 25_000, "a #25000"])
    expect(performance.now() - start).toBeLessThan(2_000)          // vorher rund 20 Sekunden
  })
  it("Abschnitte mit eindeutigen Marken", () => {
    expect(splitLyrics(TEXT).map(({ mark, name, lines }) => [mark, name, lines])).toEqual([
      [null, "", ["Titel", ""]], ["verse 1", "Verse 1", ["Über den Dächern", "(ooh)", ""]], ["chorus", "Chorus", ["Hallo"]], ["verse 2", "Verse 2", []], ["chorus #2", "Chorus #2", [""]],
    ])
    expect(splitLyrics("[A]\nx").map((x) => x.mark)).toEqual(["a"])
    expect(splitLyrics("[Chorus #2]\n[Chorus]\n[Chorus]").map((x) => x.mark)).toEqual(["chorus #2", "chorus", "chorus #3"])
  })
  it("Marken passen in den Song, auch lange und gleiche", () => {
    const marks = splitLyrics(`[${"🎵".repeat(200)}]\n`.repeat(12)).flatMap((x) => x.mark ?? [])
    expect([new Set(marks).size, Math.max(...marks.map((m) => [...m].length)) <= MAX_MARK]).toEqual([12, true])
  })
  it("was eine Marke ist", () => {
    expect(["[Intro]", "  [ Verse 1 ]\t", "[Chorus]\r"].map(markerName)).toEqual(["Intro", "Verse 1", "Chorus"])
    expect(["", "[]", "[ ]", "[Chorus] Hallo", "[Text](https://a.b)", "(ooh)", "[[A]]", "[A"].map(markerName)).toEqual(Array(8).fill(null))
  })
  it("kein Zeichen geht verloren", () => {
    const random = seededRandom(3), stuecke = ["\n", "\r\n", "[Verse 1]", "[Chorus]", " ", "\t", "ä", "[", "]", "Hallo", "\n\n", "🎵", "\r"]
    for (const text of ["", "\n", "[A]", "\n[A]", "[A]\n", TEXT, ...Array.from({ length: 500 }, () => Array.from({ length: 30 }, () => stuecke[Math.floor(random() * stuecke.length)]).join(""))]) {
      expect(joinLyrics(splitLyrics(text))).toBe(text)
    }
  })
})

it("Art und Nummer nach dem Namen, nächste Strophe", () => {
  expect(["Strophe 2", "Vers", "Pre-Chorus", "Vor-Refrain", "REFRAIN", "Hook", "Brücke", "Gitarrensolo", "Vorspiel", "Ende", "Kalender", "Universe"].map(kindOfName))
    .toEqual(["verse", "verse", "prechorus", "prechorus", "chorus", "chorus", "bridge", "solo", "intro", "outro", null, null])
  expect(["Verse 2", "2. Strophe", "Refrain"].map(numberOfName)).toEqual([2, 2, null])
  expect(["", "[Verse]", TEXT].map((x) => nextVerse(splitLyrics(x)))).toEqual(["Verse 1", "Verse 2", "Verse 3"])
})
it("Marke einfügen: in die leere Zeile, sonst darunter, nie mitten in ein Wort", () => {
  const rein = (text: string, cursor: number) => { const { at, piece } = insertMarker(text, cursor, "Chorus"); return text.slice(0, at) + piece + text.slice(at) }
  expect([rein("", 0), rein("Hallo", 2), rein("Hallo\n", 6), rein("Hallo\nWelt", 0)]).toEqual(["[Chorus]\n", "Hallo\n\n[Chorus]\n", "Hallo\n[Chorus]\n", "Hallo\n\n[Chorus]\n\nWelt"])
})
it("gesungen wird der Text nur, wenn er unverändert als ganze Zeilen im Auftrag steht", () => {
  const text = "\n[Verse]\nHallo Welt\n"
  expect(["Rock.\nLyrics:\n[Verse]\nHallo Welt", "[Verse]\nHallo Welt\nUnd leise."].map((p) => singsLyrics(p, text))).toEqual([true, true])
  expect([singsLyrics("Lyrics:\n[Verse]\nHallo Welten", text), singsLyrics("Lyrics:\n[Verse]\nHallo", text), singsLyrics("Rock", " \n"), singsLyrics("Rock mit a", "a")]).toEqual([false, false, false, false])
})

const teil = (id: string, kind: Section["kind"], name = "", lyrics_section: string | null = null): Section => ({ id, name, kind, tick_start: Number(id.slice(1)) * 1920, tick_end: Number(id.slice(1)) * 1920 + 1920, lyrics_section })
const vorschlag = (sections: Section[], ...marken: string[]) => Object.values(suggestLinks(sections, splitLyrics(marken.map((m) => `[${m}]`).join("\n"))))

describe("Marken und Abschnitte", () => {
  it("nach Art und Reihenfolge, der Refrain kehrt wieder", () => {
    const song = [teil("s0", "intro"), teil("s1", "verse"), teil("s2", "chorus"), teil("s3", "verse"), teil("s4", "chorus"), teil("s5", "outro")]
    expect(vorschlag(song, "Verse 1", "Chorus", "Verse 2")).toEqual([null, "verse 1", "chorus", "verse 2", "chorus", null])
    expect(vorschlag(song, "Strophe", "Refrain", "Refrain", "Outro")).toEqual([null, "strophe", "refrain", null, "refrain #2", "outro"])
    expect(vorschlag([...song].reverse(), "Verse 1", "Verse 2")).toEqual([null, "verse 1", null, "verse 2", null, null])
  })
  it("Name und Nummer gehen vor, Fremdes bleibt frei, Zugeordnetes auch", () => {
    expect(vorschlag([teil("s0", "verse", "Strophe 2"), teil("s1", "verse", "Strophe 1"), teil("s2", "verse", "Strophe 3")], "Verse 1", "Verse 2")).toEqual(["verse 2", "verse 1", null])
    expect(vorschlag([teil("s0", "other", "Rap"), teil("s1", "other", "Refrain"), teil("s2", "other", "Lärm")], "Chorus", "RAP", "Verse")).toEqual(["rap", "chorus", null])
    expect(vorschlag([teil("s0", "verse", "", "verse 2"), teil("s1", "verse"), teil("s2", "verse", "", "gibt es nicht")], "Verse 1", "Verse 2", "Verse 3")).toEqual(["verse 2", "verse 1", "verse 3"])
    expect(vorschlag([teil("s0", "verse")])).toEqual([null])
  })
  it("zuordnen: mehrere auf einmal, Unverändertes behält sein Objekt", () => {
    const song = { sections: [teil("s0", "verse"), teil("s1", "chorus")] } as unknown as Song
    const next = linkLyrics(song, { s1: "chorus", fremd: "x" })
    expect(next.sections.map((s) => s.lyrics_section)).toEqual([null, "chorus"]); expect(next.sections[0]).toBe(song.sections[0])
    expect(linkLyrics(next, { s0: null, s1: "chorus" })).toBe(next); expect(linkLyrics(song, { s0: "" })).toBe(song)
    expect([...linkLyrics(song, { s0: "🎵".repeat(99) }).sections[0].lyrics_section!].length).toBe(MAX_MARK)
  })
})
