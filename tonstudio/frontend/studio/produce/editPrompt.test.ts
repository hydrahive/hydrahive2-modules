import { describe, expect, it } from "vitest"
import type { Section, Song } from "../../types"
import { EDIT_KINDS, editProblem, editPrompt, editSpans, fitsLonger, type EditWish } from "./editPrompt"
import { buildPrompt, vocalsIn } from "./prompt"
import { lateOf } from "./takeOffset"

const teil = (id: string, kind: Section["kind"], von: number, bis: number): Section => ({ id, name: id, kind, tick_start: von * 960, tick_end: bis * 960, lyrics_section: null })
/** 120 BPM: 960 Ticks sind eine Sekunde */
const lied = { tempo_map: [{ tick: 0, bpm: 120 }], sections: [teil("c", "chorus", 14, 30), teil("a", "intro", 0, 10), teil("b", "verse", 10, 14)] } as unknown as Song
const fassung = (from_s = 0, duration = 40) => ({ from_s, result: { source_rel: "x", duration } })
const w = (more: Partial<EditWish>): EditWish => ({ kind: "remove", instrument: { id: "drums", text: "" }, other: { id: "own", text: "" }, sectionId: null, seconds: 20, ...more })
const own = (text: string) => ({ id: "own", text }) as const

describe("Auftrag je Art", () => {
  const spans = editSpans(lied, fassung())
  it("eine Änderung, alles andere bleibt ausdrücklich, kein Gesang", () => {
    for (const kind of EDIT_KINDS) {
      const text = editPrompt(w({ kind, other: { id: "piano", text: "" } }), spans[1], 40)
      expect(text).toMatch(/Keep .*(exactly as|total length)/); expect(vocalsIn(text)).toBe(false)
    }
    expect(editPrompt(w({}), undefined, 40)).toBe("Remove the drums and percussion from this recording completely. Do not add anything in its place. Keep everything else exactly as it is: the same melody, chords, rhythm, tempo, timing, sound, mix and total length. Instrumental only, no vocals.")
    expect(editPrompt(w({ kind: "add", instrument: own("  solo   violin ") }), undefined, 40)).toMatch(/^Add solo violin to this recording/)
    expect(editPrompt(w({ kind: "swap", instrument: { id: "guitar", text: "" }, other: { id: "piano", text: "" } }), undefined, 40)).toMatch(/^Replace the guitars in this recording with piano, playing exactly the same notes/)
    expect(editPrompt(w({ kind: "isolate", instrument: { id: "bass", text: "" } }), undefined, 40)).toMatch(/leave only the bass\./)
  })
  it("Abschnitt mit Zeiten aus dem Song, bezogen auf die Datei der Fassung", () => {
    expect(spans.map((x) => [x.section.id, x.from, x.to])).toEqual([["a", 0, 10], ["b", 10, 14], ["c", 14, 30]])
    expect(editPrompt(w({ kind: "section" }), spans[1], 40)).toMatch(/^Recreate only the part from 0:10\.0 to 0:14\.0 of this recording \(a verse\).* Keep everything before 0:10\.0 and after 0:14\.0 exactly as it is/)
    expect(editPrompt(w({ kind: "section" }), spans[0], 40)).toMatch(/Keep everything after 0:10\.0 exactly/); expect(editPrompt(w({ kind: "section" }), spans[2], 30)).toMatch(/Keep everything before 0:14\.0 exactly/)
    expect(editSpans(lied, fassung(12, 10), 0.25).map((x) => [x.section.id, x.from, x.to])).toEqual([["b", 0, 2.3], ["c", 2.3, 10]])
    expect(editSpans(lied, fassung(0, 10.5)).map((x) => x.section.id)).toEqual(["a"])
  })
  it("verlängern nennt die neue Länge und bleibt unter der Grenze", () => {
    expect(editPrompt(w({ kind: "extend" }), undefined, 74.04)).toMatch(/^Extend this recording by 20 seconds at the end, to a total length of 1:34\.0\./)
    expect([fitsLonger(287, 20), fitsLonger(287.1, 20)]).toEqual([true, false])
  })
  it("was noch fehlt", () => {
    const problem = (more: Partial<EditWish>, span = spans[0], duration = 40) => editProblem(w(more), span, duration)
    expect([problem({}), problem({ instrument: own("  ") }), problem({ kind: "swap" }), problem({ kind: "swap", other: { id: "drums", text: "" } }), problem({ kind: "swap", instrument: own("Horn"), other: own("horn ") }), problem({ kind: "extend" }, undefined, 300)])
      .toEqual([null, "instrument", "instrument", "same", "same", "long"])
    expect(editProblem(w({ kind: "section" }), undefined, 40)).toBe("section")
  })
})

it("Gesang: sicher ja, sicher nein, sonst unbekannt", () => {
  const wunsch = { style: "rock", extra: "", faith: "close", lyrics: "", vocals: false, voice: "female" } as const, text = (more: object) => buildPrompt({ ...lied, key: null } as Song, 0, { ...wunsch, ...more })
  expect([text({}), text({ extra: "ohne Gesang, düster" }), text({ vocals: true }), text({ vocals: true, voice: "choir", lyrics: "Hallo" })].map(vocalsIn)).toEqual([false, false, true, true])
  expect([text({ extra: "mit Chor" }), "Make it rock.", `${text({})} Add a choir.`, `Add singing voices. ${text({})}`].map(vocalsIn)).toEqual([null, null, null, null])
})
it("Versatz einer nachbearbeiteten Fassung läuft über ihre Ausgangsfassung", () => {
  const [v, q, f] = [1, 2, 3].map((x) => new Float32Array([x])), mit = (werte: Record<string, number>) => (a: Float32Array, b: Float32Array) => { const s = werte[`${a[0]}${b[0]}`]; return { seconds: s ?? 0, sure: s !== undefined } }
  expect(lateOf(v, f, null, 1, mit({ 13: 0.05 }))).toBe(0.05)
  expect(lateOf(v, f, q, 1, mit({ 12: 0.04, 23: 0.03, 13: 0.9 }))).toBeCloseTo(0.07, 12)
  expect(lateOf(v, f, q, 1, mit({ 12: 0.04, 13: 0.06 }))).toBe(0.06); expect(lateOf(v, f, q, 1, mit({ 12: 0.04 }))).toBe(0.04); expect(lateOf(v, f, q, 1, mit({}))).toBe(0)
})
