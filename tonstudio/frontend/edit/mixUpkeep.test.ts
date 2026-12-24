// Umbau des Songs mit Mix-Ständen: Kurven wandern mit, Gelöschtes verschwindet, Kopien kommen dazu.
import { describe, expect, it } from "vitest"
import type { Section, Song } from "../types"
import type { AutomationPoint } from "./automationModel"
import { lastCurveTick, lastStoredTick } from "./automationMove"
import { deleteGroup, duplicateGroup, groupTracks, leaveGroup, releaseGroup } from "./groups"
import { MAX_TICK } from "./limits"
import { applyMix, matchingMix, saveMix } from "./mixes"
import { deleteSection, duplicateSection, moveSection } from "./sections"
import { addTrack, deleteTrack, duplicateTrack, moveTrack } from "./tracks"

const T = 1920, WANN = "2026-12-24T08:00:00Z"
const section = (id: string, n: number): Section => ({ id, name: id, kind: "verse", tick_start: n * T, tick_end: (n + 1) * T, lyrics_section: null })
const auto = (...points: AutomationPoint[]) => [{ param: "gain_db" as const, on: true, points }]
const kette = (source: string) => ({ on: true, source, pitch: null, amount_db: 12, attack_ms: 5, release_ms: 200 })
const spur = (id: string, group?: string, mehr: object = {}) => ({ id, name: id, kind: "audio", clips: [], gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], ...(group && { group }), ...mehr })
const KURVE = auto({ tick: 0, value: -20 }, { tick: T + 500, value: -5 }, { tick: 3 * T - 100, value: -40 })
/** Drei Abschnitte. Dieselbe Kurve an Spur, Gruppe und Summe, t1 und g1 hören auf t2 */
const song = {
  title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: ["a", "b", "c"].map(section), patterns: {},
  tracks: [spur("t1", "g1", { gain_db: -6, automation: KURVE, sidechain: kette("t2") }), spur("t2", "g1"), spur("t3")],
  groups: [{ id: "g1", name: "G", color: null, mute: false, solo: false, gain_db: -3, automation: KURVE, sidechain: kette("t2") }],
  master: { gain_db: 0, loudness_lufs: -14, automation: KURVE }, lyrics: { ref: null }, score: { ref: null },
} as unknown as Song
/** m1 ist eingestellt */
const mit = saveMix(song, "A", WANN)
/** Derselbe Stand, im Song steht aber alles auf Grundstellung */
const nurImStand = (): Song => ({
  ...mit, tracks: song.tracks.map((t) => ({ ...spur(t.id, t.group) })) as unknown as Song["tracks"], groups: [{ id: "g1", name: "G", color: null, mute: false, solo: false }], master: { gain_db: 0, loudness_lufs: -14 },
})

describe("Songablauf", () => {
  it.each<[string, (s: Song) => Song]>([
    ["verschieben", (s) => moveSection(s, "c", 0)], ["verdoppeln", (s) => duplicateSection(s, "b")], ["löschen", (s) => deleteSection(s, "a")],
  ])("%s: Die Kurven im Stand wandern genau wie die im Song", (_name, umbau) => {
    const n = umbau(mit)
    expect(n.master.automation![0].points).not.toEqual(KURVE[0].points)
    expect(n.mixes![0].tracks.t1.automation).toEqual(n.tracks[0].automation); expect(n.mixes![0].groups.g1.automation).toEqual(n.groups![0].automation)
    expect(n.mixes![0].master.automation).toEqual(n.master.automation); expect(matchingMix(n)?.id).toBe("m1")
    expect(n.mixes![0].tracks.t2).toBe(mit.mixes![0].tracks.t2)
    const allein = umbau(nurImStand())
    expect(allein.mixes).toEqual(n.mixes); expect(applyMix(allein, "m1").tracks[0].automation).toEqual(n.tracks[0].automation)
  })
  it("Ohne Kurven bleiben die Stände dieselben Objekte", () => {
    const leer = nurImStand()
    const s = saveMix({ ...leer, mixes: undefined }, "leer", WANN)
    expect(moveSection(s, "c", 0).mixes).toBe(s.mixes)
  })
  it("Auch der letzte Punkt eines Standes zählt für die Länge", () => {
    // Die Zeitachse richtet sich nur nach dem, was gerade gilt.
    expect([lastStoredTick(nurImStand()), lastCurveTick(nurImStand()), lastCurveTick(mit)]).toEqual([3 * T - 100, 0, 3 * T - 100])
    const weit = { ...nurImStand(), mixes: [{ ...mit.mixes![0], master: { gain_db: 0, loudness_lufs: -14, automation: auto({ tick: MAX_TICK, value: 0 }) as Song["master"]["automation"] } }] }
    expect(() => duplicateSection(weit, "b")).toThrow("So lang darf ein Song nicht werden.")
  })
  it("Wüchsen die Kurven der Stände beim Verdoppeln über die Grenze, bleibt der Song, wie er war", () => {
    const dicht = auto(...Array.from({ length: 1900 }, (_, i) => ({ tick: T + i, value: i % 2 })))
    const einer = { ...mit.mixes![0], tracks: { t1: { automation: dicht }, t2: { automation: dicht } }, groups: {}, master: { gain_db: 0, loudness_lufs: -14 } }
    const s: Song = { ...nurImStand(), mixes: Array.from({ length: 20 }, (_, i) => ({ ...einer, id: `m${i + 1}` })) }
    expect(() => duplicateSection(s, "b")).toThrow(/Automations-Punkte passen nicht in alle Mix-Stände/)
  })
})

describe("Löschen räumt auf", () => {
  it("Spur: Eintrag weg, Seitenketten verlieren den Auslöser wie im Song, der Stand passt weiter", () => {
    const n = deleteTrack(mit, "t2")
    expect(Object.keys(n.mixes![0].tracks)).toEqual(["t1", "t3"]); expect(n.mixes![0].tracks.t1.sidechain).toMatchObject({ on: true, source: null })
    expect(n.mixes![0].groups.g1.sidechain!.source).toBeNull(); expect(matchingMix(n)?.id).toBe("m1")
    expect(deleteTrack(nurImStand(), "t2").mixes).toEqual(n.mixes); expect(mit.mixes![0].tracks.t2).toEqual({})
  })
  it.each<[string, (s: Song) => Song, string[]]>([
    ["löschen", (s) => deleteGroup(s, "g1"), ["t3"]], ["auflösen", (s) => releaseGroup(s, "g1"), ["t1", "t2", "t3"]], ["leeren", (s) => leaveGroup(s, ["t1", "t2"]), ["t1", "t2", "t3"]],
    ["alle in eine neue Gruppe", (s) => groupTracks(s, ["t1", "t2"], "neu"), ["t1", "t2", "t3"]],
  ])("Gruppe %s: Ihr Eintrag ist weg, der Rest passt", (_name, umbau, spuren) => {
    const n = umbau(mit)
    expect(n.mixes![0].groups).toEqual({}); expect(Object.keys(n.mixes![0].tracks)).toEqual(spuren); expect(matchingMix(n)?.id).toBe("m1")
  })
  it("Umsortieren lässt die Stände in Ruhe", () => expect(moveTrack(mit, "t3", 0).mixes).toBe(mit.mixes))
  it("Neue Spuren und Gruppen erben nichts, auch wenn ein Stand ins Leere zeigt", () => {
    const s: Song = { ...song, mixes: [{ ...mit.mixes![0], tracks: { t7: { gain_db: -9, sidechain: kette("t8") } }, groups: { g5: { mute: true } } }] }
    expect(addTrack(s, { kind: "audio" }).tracks.at(-1)!.id).toBe("t9"); expect(duplicateTrack(s, "t3").tracks.at(-1)!.id).toBe("t9")
    expect(groupTracks(s, ["t3"], "x").groups!.at(-1)!.id).toBe("g6")
  })
})

describe("Verdoppeln", () => {
  it("Spur: Die Kopie steht in jedem Stand wie ihr Original", () => {
    const n = duplicateTrack(nurImStand(), "t1")
    const kopie = n.tracks[1].id
    expect(n.mixes![0].tracks[kopie]).toBe(mit.mixes![0].tracks.t1); expect(n.mixes![0].groups).toBe(mit.mixes![0].groups)
    expect(applyMix(n, "m1").tracks[1]).toMatchObject({ id: kopie, gain_db: -6, sidechain: { source: "t2" } }); expect(matchingMix(duplicateTrack(mit, "t1"))?.id).toBe("m1")
  })
  it("Gruppe: samt Spuren, Seitenketten hören im Stand auf die Kopie", () => {
    const n = duplicateGroup(mit, "g1")
    const [stand, neu] = [n.mixes![0], n.groups![1]]
    const [a, b] = n.tracks.filter((t) => t.group === neu.id)
    expect(stand.tracks[a.id].sidechain!.source).toBe(b.id); expect(stand.groups[neu.id].sidechain!.source).toBe(b.id); expect(stand.tracks.t1.sidechain!.source).toBe("t2")
    expect(matchingMix(n)?.id).toBe("m1"); expect(Object.keys(stand.tracks).length).toBe(5)
  })
  it("Kennt ein Stand das Original nicht, kennt er auch die Kopie nicht", () => {
    const s = addTrack(mit, { kind: "audio" })
    expect(duplicateTrack(s, s.tracks.at(-1)!.id).mixes).toBe(mit.mixes)
  })
})
