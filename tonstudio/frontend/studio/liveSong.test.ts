// Live-Umschalten ohne Browser: Wo wird umgeschaltet, und welche Noten liegen dann wo?
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import type { MidiEvent, MidiTrack, Note, Pattern, Song } from "../types"
import { choose, heardTick, isOver, jumped, loopChanged, nextOf, nowOf, planAt, prepareJump, type LivePlan } from "./livePlan"
import { LIVE_BARS, liveSong, type LiveCache } from "./liveSong"
import { pruned, windowAt, windowFits } from "./liveWindow"

const BAR = 1920
const muster = (pitch: number, length = BAR, events: MidiEvent[] = []): Pattern =>
  ({ name: "", kind: "drums", length, grid: { steps: 16, swing: 0 }, events, notes: Array.from({ length: length / 480 }, (_, i): Note => [i * 480, 240, pitch + i, 100]) })
const spur = (id: string, parts: [string, number, number][], more: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { drums: true },
  parts: parts.map(([pattern_id, tick_start, length], i) => ({ id: `${id}${i}`, pattern_id, tick_start, length, offset: 0, mute: false })), ...more }) as unknown as MidiTrack
/** Spur „a“: Blöcke (30er) über acht Takte, A (50er) ein Takt, B (60er) zwei Takte, C (80er) halber Takt */
const lied = (more: Partial<MidiTrack> = {}, signature_map = [{ tick: 0, num: 4, den: 4 }]) => ({
  id: "s", tempo_map: [{ tick: 0, bpm: 120 }], signature_map,
  patterns: { p: muster(30), a: muster(50), b: muster(60, 2 * BAR), c: muster(80, BAR / 2) },
  tracks: [spur("a", [["p", 0, 8 * BAR]], { slots: { A: "a", B: "b", C: "c" }, ...more }), spur("x", [["p", 0, 8 * BAR]])],
}) as unknown as Song
const song = lied()
const an = (tick: number, loop: { from: number; to: number } | null = null, s = song) => ({ song: s, tick, loop })
/** „Viertel:Ton“ je Anschlag der Spur „a“ in einem Bereich */
const toene = (plan: LivePlan, from: number, to: number, loop: { from: number; to: number } | null = null, s = song) => {
  const live = liveSong(s, new Map([["a", plan]]), loop)
  return flattenSong(live)[0].events.flatMap((e) => (e.type === "on" && e.time >= from / 960 && e.time < to / 960 ? [`${e.time * 2}:${e.pitch}`] : []))
}

describe("Zeitplan", () => {
  it("ohne Loop: nächstes Taktende, zu knapp davor das übernächste; nur diese Spur ändert sich", () => {
    const plan = choose(undefined, "A", an(500))
    expect([plan, nowOf(plan, 500), nextOf(plan, 500), nowOf(plan, BAR), nextOf(plan, BAR)]).toEqual([{ segments: [{ from: 0, slot: null }, { from: BAR, slot: "A" }] }, null, "A", "A", undefined])
    expect(choose(undefined, "A", an(BAR - 200)).segments[1].from).toBe(2 * BAR)
    expect(toene(plan, 960, 2 * BAR)).toEqual(["2:32", "3:33", "4:50", "5:51", "6:52", "7:53"])
    const live = liveSong(song, new Map([["a", plan]]), null)
    expect(live.tracks[1]).toBe(song.tracks[1])
    expect([live.patterns.p === song.patterns.p, live.tempo_map === song.tempo_map, liveSong(song, new Map(), null) === song]).toEqual([true, true, true])
  })
  it("Taktwechsel im Song: Umgeschaltet wird am Taktstrich der Taktkarte", () => {
    const s = lied({}, [{ tick: 0, num: 4, den: 4 }, { tick: BAR, num: 7, den: 8 }])
    expect(choose(undefined, "A", an(BAR + 5, null, s)).segments[1].from).toBe(BAR + 1680)
    expect(choose(undefined, "A", an(BAR - 100, null, s)).segments[1].from).toBe(BAR + 1680)
  })
  it("zweimal umgeschaltet: der letzte gilt; zurück auf das Laufende: nichts wartet mehr", () => {
    const eins = choose(undefined, "A", an(100))
    expect(choose(eins, "B", an(300)).segments).toEqual([{ from: 0, slot: null }, { from: BAR, slot: "B" }])
    const zurueck = choose(eins, null, an(300))
    expect([nextOf(zurueck, 300), isOver(zurueck, 300), isOver(eins, 300)]).toEqual([undefined, true, false])
  })
  it("was schon gesendet wird, bleibt: Der neue Wunsch kommt einen Takt später", () => {
    const plan = choose(choose(undefined, "A", an(100)), "B", an(BAR - 100))
    expect(plan.segments).toEqual([{ from: 0, slot: null }, { from: BAR, slot: "A" }, { from: 2 * BAR, slot: "B" }])
  })
  it("zurück zu „Song“ am Taktende, danach ist Live vorbei", () => {
    const plan = choose(planAt(an(0), "A"), null, an(BAR + 10))
    expect(toene(plan, BAR, 3 * BAR)).toEqual(["4:50", "5:51", "6:52", "7:53", "8:30", "9:31", "10:32", "11:33"])
    expect([isOver(plan, BAR + 10), isOver(plan, 2 * BAR)]).toEqual([false, true])
  })
  it("Zeitversatz der Spur: gerechnet wird mit der Stelle, die sie selbst gerade spielt, auch über den Loop-Sprung", () => {
    const loop = { from: BAR, to: 2 * BAR }
    expect([heardTick(an(960), 500), heardTick(an(960), -500), heardTick(an(100), 500)].map(Math.round)).toEqual([480, 1440, 0])
    expect([heardTick(an(BAR + 100, loop), 500), heardTick(an(2 * BAR - 100, loop), -500)].map(Math.round)).toEqual([2 * BAR - 380, BAR + 380])
  })
  it("Loop geändert: Was auf den Sprung wartete, sucht eine neue Stelle", () => {
    const wartet = choose(undefined, "A", an(100, { from: 0, to: BAR }))
    expect([wartet.jump, loopChanged(wartet, an(200)).segments[1]]).toEqual(["A", { from: BAR, slot: "A" }])
  })
})

describe("Loop", () => {
  it.each([["Taktende auf dem Loop-Ende", { from: 0, to: BAR }, 100], ["Sprung vor dem Taktende", { from: 0, to: 1.5 * BAR }, BAR + 100]] as const)("%s: Umgeschaltet wird am Loop-Anfang", (_, loop, tick) => {
    const plan = choose(undefined, "A", an(tick, loop))
    expect([plan.jump, prepareJump(plan, an(tick, loop))]).toEqual(["A", plan])
    // Kurz vor dem Sprung: vorn schon das neue Pattern, ab der laufenden Stelle noch das alte
    const kurz = prepareJump(plan, an(loop.to - 400, loop))
    expect(kurz.cut).toBe(loop.to - 400)
    expect(toene(kurz, 0, 960, loop)).toEqual(["0:50", "1:51"])
    const danach = jumped(kurz, an(50, loop))
    expect(danach).toEqual({ segments: [{ from: 0, slot: "A" }] })
    expect([prepareJump(danach, an(loop.to - 300, loop)), jumped(danach, an(20, loop))]).toEqual([danach, danach])
  })
  it("klingende Noten des alten Patterns enden erst am Sprung", () => {
    const loop = { from: 0, to: BAR }
    const s = lied()
    s.patterns.p = { ...s.patterns.p, notes: [[0, BAR, 30, 100]] }
    const kurz = prepareJump(choose(undefined, "A", an(100, loop, s)), an(1500, loop, s))
    const { events } = flattenSong(liveSong(s, new Map([["a", kurz]]), loop))[0]
    expect(events.filter((e) => e.type !== "event" && e.pitch === 30).map((e) => [e.type, Math.round(e.time * 960)]).slice(0, 2)).toEqual([["on", 1499], ["off", BAR]])
  })
  it("nach dem Sprung beginnt das Pattern neu, auch wenn mitten im Loop umgeschaltet wurde", () => {
    const loop = { from: 0, to: 3 * BAR }
    const plan = choose(undefined, "B", an(100, loop))
    expect(toene(plan, BAR, 3 * BAR, loop).map((x) => x.split(":")[1])).toEqual(["60", "61", "62", "63", "64", "65", "66", "67"])
    const danach = jumped(prepareJump(plan, an(3 * BAR - 300, loop)), an(10, loop))
    expect(toene(danach, 0, 3 * BAR, loop).map((x) => x.split(":")[1])).toEqual(["60", "61", "62", "63", "64", "65", "66", "67", "60", "61", "62", "63"])
  })
  it("zu knapp vor dem Sprung: gilt einen Durchlauf später", () => {
    const loop = { from: 0, to: BAR }
    const spaet = choose(undefined, "A", an(BAR - 100, loop))
    expect([spaet.wish, nextOf(spaet, BAR - 100)]).toEqual(["A", "A"])
    expect(jumped(spaet, an(30, loop))).toMatchObject({ jump: "A", segments: [{ from: 0, slot: null }] })
  })
})

describe("Noten", () => {
  it("Pattern kürzer als ein Takt wiederholt sich, ein längeres läuft über den Taktstrich", () => {
    const ab = (slot: "B" | "C") => toene(choose(undefined, slot, an(0)), BAR, 3 * BAR).map((x) => Number(x.split(":")[1]))
    expect([ab("C"), ab("B")]).toEqual([[80, 81, 80, 81, 80, 81, 80, 81], [60, 61, 62, 63, 64, 65, 66, 67]])
  })
  it("Spur ohne Blöcke klingt 64 Takte ab der Umschaltstelle, sonst mindestens bis zum Songende", () => {
    const leer = lied({ parts: [] })
    const plan = choose(undefined, "A", an(0, null, leer))
    expect(toene(plan, 0, 1e9, null, leer)).toHaveLength(LIVE_BARS * 4)
    expect(liveSong(leer, new Map([["a", plan]]), null).tracks[0]).toMatchObject({ parts: [{ tick_start: 0, length: (LIVE_BARS + 1) * BAR }] })
  })
  it("Transponieren und Anschlag-Versatz zählen einmal", () => {
    const s = lied({ transpose: 12, velocity_offset: 40 })
    const [erste] = flattenSong(liveSong(s, new Map([["a", planAt(an(0), "A")]]), null))[0].events
    expect(erste).toMatchObject({ pitch: 62, velocity: 127 })
  })
  it("Regler: Lautstärke der Spur bleibt, das Pedal der alten Noten nicht", () => {
    const s = lied()
    s.patterns.p = muster(30, BAR, [[0, "cc", 7, 90], [10, "cc", 64, 127]])
    const { events } = flattenSong(liveSong(s, new Map([["a", choose(undefined, "A", an(100, null, s))]]), null))[0]
    expect(events.flatMap((e) => (e.type === "event" && e.time >= 2 ? [e.event.slice(1)] : []))).toEqual([["cc", 121, 0], ["cc", 7, 90]])
  })
  it("gleiche Eingaben liefern dieselben Objekte, geänderte Noten nicht", () => {
    const cache: LiveCache = new Map()
    const plans = new Map([["a", planAt(an(0), "A")]])
    const teile = (s: Song) => { const l = liveSong(s, plans, null, cache); const t = l.tracks[0] as MidiTrack; return [t.parts, l.patterns[t.parts[0].pattern_id]] }
    const [parts, pattern] = teile(song)
    const lauter = teile({ ...song, tracks: song.tracks.map((t) => ({ ...t, gain_db: 3 })) })
    expect([lauter[0] === parts, lauter[1] === pattern]).toEqual([true, true])
    expect(teile({ ...song, patterns: { ...song.patterns, a: muster(55) } })[1]).not.toBe(pattern)
  })
})

describe("Stopp und Ausschnitt", () => {
  it("Stopp ab dem Taktende: danach keine Note, auch nicht die Blöcke des Songs", () => {
    const plan = choose(undefined, "stop", an(100))
    expect([toene(plan, 0, 1e9), nextOf(plan, 100), nowOf(plan, BAR), isOver(plan, 9 * BAR)]).toEqual([["0:30", "1:31", "2:32", "3:33"], "stop", "stop", false])
  })
  it("schweigende Audiospur und eingefrorene werden stumm, ihre Blöcke bleiben dieselben Objekte", () => {
    const s = lied({ frozen: true }), plans = new Map([["a", planAt(an(0), "stop")]])
    const [still, laut] = [new Set(["a"]), new Set<string>()].map((muted) => liveSong(s, plans, null, new Map(), { window: null, muted }).tracks[0] as MidiTrack)
    expect([still.mute, still.parts === (s.tracks[0] as MidiTrack).parts, laut === s.tracks[0]]).toEqual([true, true, true])
  })
  it("Ausschnitt: Note für Note dasselbe wie das Ganze, mit Wahrscheinlichkeit, langen Tönen und Umschalten", () => {
    const s = lied()
    s.patterns.b = { ...muster(60, 2 * BAR), notes: [[100, 5000, 40, 90], ...Array.from({ length: 16 }, (_, i): Note => [i * 240, 100, 60 + (i % 5), 90, { p: 0.5 }])] }
    const plan = choose(choose(planAt(an(0, null, s), "B"), "A", an(20 * BAR + 5, null, s)), "B", an(23 * BAR + 5, null, s))
    const noten = (window: { from: number; to: number } | null) => flattenSong(liveSong(s, new Map([["a", plan]]), null, new Map(), { window, muted: new Set() }))[0].events
      .flatMap((e) => (e.type === "event" ? [] : [`${e.type} ${e.pitch} ${Math.round(e.time * 960)}`]))
    const ganz = noten(null)
    for (const tick of [0, 9 * BAR + 77, 19 * BAR, 22 * BAR, 40 * BAR + 1000]) {
      const w = windowAt(an(tick, null, s)), zeit = (x: string) => Number(x.split(" ")[2])
      const drin = (x: string) => zeit(x) >= w.from && zeit(x) < w.to
      expect(noten(w).filter(drin), `${tick}`).toEqual(ganz.filter(drin))
    }
  })
  it("der Ausschnitt wandert rechtzeitig mit und umfasst einen Loop ganz; vergangene Segmente fallen weg", () => {
    const w = windowAt(an(100 * BAR))
    expect([w, windowFits(w, an(100 * BAR)), windowFits(w, an(114 * BAR)), windowFits(w, an(116 * BAR)), windowFits(w, an(90 * BAR))]).toEqual([{ from: 98 * BAR, to: 131 * BAR }, true, true, false, false])
    const loop = { from: BAR, to: 80 * BAR }, l = windowAt(an(5 * BAR, loop))
    expect([l.from <= BAR, l.to >= 80 * BAR, windowFits(l, an(79 * BAR, loop))]).toEqual([true, true, true])
    const plan: LivePlan = { segments: [{ from: 0, slot: "A" }, { from: BAR, slot: "B" }, { from: 2 * BAR, slot: "stop" }] }
    expect([pruned(plan, BAR + 5).segments.length, pruned(plan, 0) === plan]).toEqual([2, true])
  })
})
