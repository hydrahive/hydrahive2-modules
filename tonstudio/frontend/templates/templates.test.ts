// Song-Vorlagen: spielbar, in der Tonart, in der richtigen Lage und ohne Lücken im Ablauf. Wie sie klingen, muss jemand hören.
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import { Budget, placeTrack } from "../core/place"
import { tempoClock } from "../core/time"
import { chordTones } from "../edit/chordNames"
import { inScale, scaleOf } from "../edit/scales"
import type { MidiTrack, Song } from "../types"
import { templateBars } from "./build"
import { EXAMPLE, loadTemplate, TEMPLATES, templateSong, type TemplateId } from "./index"
import { BAR, bassPattern, chordPattern, chordsOf, melodyPattern } from "./notation"

const ALLE = [...TEMPLATES, EXAMPLE], IDS = ALLE.map((t) => t.id)
const FILE = join(__dirname, "../../tests/song_templates.json")
const lied = async (id: TemplateId) => (await templateSong(id, id)) as Song
const spuren = (s: Song) => s.tracks as MidiTrack[]
const ende = (s: Song) => s.sections[s.sections.length - 1].tick_end
const klang = (s: Song, t: MidiTrack) => placeTrack(s.patterns, t, new Budget()).notes
const akkord = (s: Song, tick: number) => chordTones(s.chords.findLast((c) => c.tick <= tick)!.name)!

describe.each(IDS)("Vorlage %s", (id) => {
  it("Eckdaten im Verzeichnis stimmen, Kennungen sind eindeutig, zweimal gebaut ergibt dasselbe", async () => {
    const s = await lied(id), info = ALLE.find((t) => t.id === id)!
    expect(info).toEqual({ id, bpm: s.bpm, time_signature: s.time_signature, key: s.key, bars: ende(s) / BAR, tracks: s.tracks.length })
    expect(templateBars(await loadTemplate(id))).toBe(info.bars)
    const ids = [...s.tracks.map((t) => t.id), ...s.sections.map((x) => x.id), ...spuren(s).flatMap((t) => t.parts.map((p) => p.id)), ...Object.keys(s.patterns)]
    expect(new Set(ids).size).toBe(ids.length)
    expect(await lied(id)).toEqual(s)
  })
  it("Abschnitte schließen lückenlos an, kein Block reicht darüber hinaus", async () => {
    const s = await lied(id)
    expect(s.sections.map((x) => x.tick_start)).toEqual([0, ...s.sections.slice(0, -1).map((x) => x.tick_end)])
    expect(s.sections.map((x) => x.kind)).toEqual(expect.arrayContaining(["intro", "verse", "chorus", "outro"]))
    for (const t of spuren(s)) for (const p of t.parts) expect([p.tick_start + p.length <= ende(s), s.patterns[p.pattern_id] !== undefined]).toEqual([true, true])
    expect(new Set(spuren(s).flatMap((t) => t.parts.map((p) => p.pattern_id))).size).toBe(Object.keys(s.patterns).length)
  })
  it("jede Spur klingt, Töne liegen in der Tonart oder im Akkord und in ihrer Lage", async () => {
    const s = await lied(id), leiter = scaleOf(s.key)!
    expect(flattenSong(s).every((t) => t.events.some((e) => e.type === "on"))).toBe(true)
    const falsch: string[] = []
    for (const t of spuren(s)) {
      if (t.instrument.drums) continue
      const melodie = (await loadTemplate(id)).tracks.find((x) => x.id === t.id)!.part === "melody"
      const [tief, hoch] = t.role === "bass" ? [28, 55] : melodie ? [55, 88] : [48, 88]
      for (const n of klang(s, t)) {
        if (!inScale(leiter, n.pitch) && !akkord(s, n.start).tones.includes(n.pitch % 12)) falsch.push(`${t.id} Takt ${n.start / BAR + 1}: ${n.pitch} ist fremd`)
        if (n.pitch < tief || n.pitch > hoch) falsch.push(`${t.id} Takt ${n.start / BAR + 1}: ${n.pitch} liegt außerhalb`)
      }
    }
    expect(falsch).toEqual([])
  })
  it("kein Ton liegt über demselben Ton", async () => {
    const s = await lied(id), doppelt: string[] = []
    for (const t of spuren(s)) {
      const bis = new Map<number, number>()
      // Wie geschrieben: Swing schiebt nur den Anfang einer Note. Was sich dadurch berührt, kürzt `flattenSong`.
      for (const n of placeTrack(s.patterns, t, new Budget(), true).notes.sort((a, b) => a.start - b.start)) {
        if (n.start < (bis.get(n.pitch) ?? 0)) doppelt.push(`${t.id} ${n.start} ${n.pitch}`)
        bis.set(n.pitch, n.end)
      }
    }
    expect(doppelt).toEqual([])
  })
  it("Strophe und Refrain unterscheiden sich in Akkorden, Dichte und Spitzenton", async () => {
    const s = await lied(id), von = (kind: string) => s.sections.findLast((x) => x.kind === kind)!
    const werte = (kind: string) => {
      const { tick_start, tick_end } = von(kind), alle = spuren(s).filter((t) => !t.instrument.drums).flatMap((t) => klang(s, t)).filter((n) => n.start >= tick_start && n.start < tick_end)
      return { dichte: alle.length / (tick_end - tick_start), spitze: Math.max(...alle.map((n) => n.pitch)), erster: s.chords.findLast((c) => c.tick <= tick_start)!.name }
    }
    const strophe = werte("verse"), refrain = werte("chorus")
    expect(refrain.erster).not.toBe(strophe.erster)
    // Mehr oder weniger Töne: Im Rock stehen im Refrain lange Akkorde statt abgestoppter Achtel.
    expect(Math.abs(refrain.dichte / strophe.dichte - 1)).toBeGreaterThan(0.1)
    expect(refrain.spitze).toBeGreaterThan(strophe.spitze)
  })
})

describe("Beispielsong und Ablage", () => {
  it("dauert 60 bis 90 Sekunden, hat Übergänge und blendet am Ende aus", async () => {
    const s = await lied("example"), sekunden = tempoClock(s.tempo_map).toSeconds(ende(s))
    expect(sekunden).toBeGreaterThan(60)
    expect(sekunden).toBeLessThan(90)
    expect(spuren(s)[0].parts.length).toBeGreaterThan(s.sections.length)
    expect(s.master.automation![0].points.at(-1)).toEqual({ tick: ende(s), value: -40 })
  })
  it("die Datei für den Servertest ist aktuell (neu schreiben: SONG_TEMPLATES=1)", async () => {
    const text = JSON.stringify(Object.fromEntries(await Promise.all(IDS.map(async (id) => [id, await templateSong(id, id)]))))
    if (process.env.SONG_TEMPLATES) writeFileSync(FILE, `${text}\n`)
    expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual(JSON.parse(text))
  })
})

describe("Schreibweise", () => {
  it("Bass, Akkorde und Melodie", () => {
    expect(bassPattern("", "C G/B", "1--. 5... 8... 3...", 36).notes.map((n) => [n[0] / 120, n[1] / 120, n[2]])).toEqual([[0, 3, 36], [4, 1, 43], [8, 1, 48], [12, 1, 40], [16, 3, 47], [20, 1, 50], [24, 1, 59], [28, 1, 47]])
    expect(chordPattern("", "C+F", "X--- ---- ---- 4...", 60).notes.map((n) => [n[0] / 120, n[1] / 120, n[2]])).toEqual([[0, 8, 60], [0, 8, 64], [0, 8, 67], [12, 1, 72]])
    expect(melodyPattern("", "C4:2 -:1 Bb4:3!").notes).toEqual([[0, 240, 60, 90], [360, 360, 70, 106]])
    expect(chordsOf("Am F+G")).toEqual([{ tick: 0, length: BAR, name: "Am" }, { tick: BAR, length: 960, name: "F" }, { tick: 2880, length: 960, name: "G" }])
  })
  it("Tippfehler fallen auf", () => {
    for (const f of [() => bassPattern("", "Hx", "1..."), () => bassPattern("", "C", "1..."), () => chordPattern("", "C", "q... .... .... ...."), () => melodyPattern("", "H4:2")]) expect(f).toThrow()
  })
})
