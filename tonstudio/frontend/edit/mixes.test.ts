// Mix-Stände anlegen, einstellen und vergleichen. Den Umbau des Songs mit Ständen prüft mixUpkeep.test.ts.
import { describe, expect, it } from "vitest"
import { isSong } from "../studio/songCheck"
import type { AudioTrack, MidiTrack, Song, TrackGroup } from "../types"
import { setLimiter, setSidechain } from "./dynamics"
import { setReturn, setSend, switchEffect } from "./effects"
import { EditError } from "./errors"
import { setGroupGain, setLoudnessTarget, setMasterGain, toggleGroupMute } from "./groups"
import { LIMITS } from "./limits"
import { applyMix, applySnapshot, deleteMix, matchingMix, mixNow, overwriteMix, renameMix, saveMix } from "./mixes"
import { MIX_FIELDS, type ChannelMix } from "./mixModel"

const WANN = "2026-12-24T08:00:00.000Z"
const kurve = (n = 2) => [{ param: "gain_db" as const, on: true, points: Array.from({ length: n }, (_, tick) => ({ tick, value: -3 })) }]
const spur = (id: string, group?: string) => ({
  id, name: id, kind: "audio", role: "full", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], clips: [], ...(group && { group }),
})
const song = {
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  key: null, chords: [], sections: [], patterns: {}, tracks: [spur("t1", "g1"), spur("t2", "g1"), spur("t3")], groups: [{ id: "g1", name: "G", color: null, mute: false, solo: false }],
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
} as unknown as Song
const T1 = { kind: "track", id: "t1" } as const, G1 = { kind: "group", id: "g1" } as const
/** Alles verstellt, was das Mischpult kennt */
function verstellt(s: Song): Song {
  for (const c of [T1, G1]) s = setSidechain(setSend(switchEffect(s, c, "filter", true), c, "echo", 0.4), c, { on: true, source: "t3" })
  s = setLimiter(setLoudnessTarget(setMasterGain(setGroupGain(toggleGroupMute(s, "g1"), "g1", -4), -2), -16), { on: true })
  s = setReturn(s, "reverb", { length_s: 5 })
  const zug = { gain_db: -6, pan: 0.5, mute: true, solo: true, automation: kurve() }
  return { ...s, tracks: s.tracks.map((t) => (t.id === "t1" ? { ...t, ...zug } : t)), groups: s.groups!.map((g) => ({ ...g, ...zug })), master: { ...s.master, automation: kurve() } }
}
const laut = verstellt(song)
const beide = saveMix({ ...laut, mixes: saveMix(song, "Leise", WANN).mixes }, "Laut", WANN)

describe("Jedes Mischpult-Feld landet im Stand", () => {
  // Bekommt eine Spur, Gruppe oder die Summe ein neues Feld, fehlt es hier und `tsc` schlägt an: Es ist zu entscheiden, ob es zum Mix gehört.
  type Rest = Exclude<keyof AudioTrack | keyof MidiTrack | keyof TrackGroup, (typeof MIX_FIELDS)[number]>
  const OHNE = {
    id: 1, name: 1, color: 1, kind: 1, role: 1, inserts: 1, group: 1, clips: 1, slots: 1, instrument: 1, transpose: 1, velocity_offset: 1, delay_ms: 1, parts: 1, frozen: 1, pads: 1,
  } satisfies Record<Rest, 1>
  const SUMME = { gain_db: 1, loudness_lufs: 1, limiter: 1, automation: 1 } satisfies Record<keyof Song["master"], 1>
  it("Spur, Gruppe, Summe, Hall und Echo", () => {
    const { tracks, groups, master, returns } = mixNow(laut)
    const felder = [...MIX_FIELDS].sort()
    expect(Object.keys(tracks.t1).sort()).toEqual(felder); expect(Object.keys(groups.g1).sort()).toEqual(felder)
    expect(felder.filter((f) => f in OHNE)).toEqual([])
    expect(Object.keys(master).sort()).toEqual(Object.keys(SUMME).sort()); expect(returns).toBe(laut.returns)
    expect(tracks.t2).toEqual({})
  })
  it.each(MIX_FIELDS)("%s: verstellt, eingestellt, wieder da, an Spur und Gruppe", (feld) => {
    const werte = mixNow(laut).tracks.t1
    const wert: ChannelMix = { [feld]: werte[feld] }
    const s = { ...song, tracks: song.tracks.map((t) => (t.id === "t1" ? { ...t, ...wert } : t)), groups: song.groups!.map((g) => ({ ...g, ...wert })) } as Song
    const mit = saveMix(s, "A", WANN)
    expect(matchingMix({ ...song, mixes: mit.mixes })).toBeUndefined()
    const da = applyMix({ ...song, mixes: mit.mixes }, "m1")
    expect(da.tracks).toEqual(s.tracks); expect(da.groups).toEqual(s.groups); expect(matchingMix(da)?.id).toBe("m1")
    expect(applySnapshot(s, mixNow(song))).toEqual(song)
  })
})

describe("Anlegen, überschreiben, umbenennen, löschen", () => {
  it("saveMix: neue ID, Name gekürzt, Zeitpunkt, der Song bleibt gültig und sonst derselbe", () => {
    expect(beide.mixes!.map((m) => [m.id, m.name, m.created_at])).toEqual([["m1", "Leise", WANN], ["m2", "Laut", WANN]])
    expect(isSong(beide)).toBe(true); expect(beide.tracks).toBe(laut.tracks); expect(beide.mixes![1].tracks.t1.automation).toBe(laut.tracks[0].automation)
    const jetzt = saveMix(song, "🎚".repeat(130))
    expect([...jetzt.mixes![0].name].length).toBe(120); expect(isSong(jetzt)).toBe(true); expect("mixes" in song).toBe(false)
    expect(saveMix(deleteMix(beide, "m1"), "C", WANN).mixes!.map((m) => m.id)).toEqual(["m2", "m3"])
  })
  it("overwriteMix: hält den jetzigen Mix fest, ID, Name, Platz und Zeitpunkt bleiben; ohne Änderung derselbe Song", () => {
    expect(overwriteMix(beide, "m2")).toBe(beide); expect(overwriteMix(beide, "weg")).toBe(beide)
    const s = overwriteMix(beide, "m1")
    expect(s.mixes![0]).toEqual({ ...beide.mixes![1], id: "m1", name: "Leise" }); expect(s.mixes![1]).toBe(beide.mixes![1])
    const anders = overwriteMix(setMasterGain(beide, -9), "m2")
    expect(anders.mixes![1].tracks).toBe(beide.mixes![1].tracks); expect(anders.mixes![1].master.gain_db).toBe(-9)
  })
  it("renameMix und deleteMix: mit dem letzten Stand geht das Feld", () => {
    expect(renameMix(beide, "m1", "Leise")).toBe(beide); expect(renameMix(beide, "weg", "x")).toBe(beide); expect(deleteMix(beide, "weg")).toBe(beide)
    const s = renameMix(beide, "m1", "Neu")
    expect(s.mixes!.map((m) => m.name)).toEqual(["Neu", "Laut"]); expect(s.mixes![1]).toBe(beide.mixes![1])
    expect(deleteMix(deleteMix(beide, "m1"), "m2")).toEqual(laut); expect("mixes" in deleteMix(saveMix(song, "x"), "m1")).toBe(false)
  })
})

describe("Einstellen und vergleichen", () => {
  it("applyMix: hin und zurück ergibt denselben Mix, Unverändertes bleibt dasselbe Objekt", () => {
    expect(applyMix(beide, "m2")).toBe(beide); expect(applyMix(beide, "weg")).toBe(beide)
    const leise = applyMix(beide, "m1")
    expect({ ...leise, mixes: undefined }).toEqual({ ...song, mixes: undefined }); expect("returns" in leise).toBe(false)
    expect(leise.tracks[1]).toBe(beide.tracks[1]); expect(leise.tracks[2]).toBe(beide.tracks[2]); expect(leise.mixes).toBe(beide.mixes)
    expect(applyMix(leise, "m2")).toEqual(beide); expect(isSong(leise)).toBe(true)
  })
  it("matchingMix: der eingestellte Stand, nach einer Änderung keiner, auch nach dem Neuladen", () => {
    expect(matchingMix(song)).toBeUndefined(); expect(matchingMix(beide)?.id).toBe("m2"); expect(matchingMix(applyMix(beide, "m1"))?.id).toBe("m1")
    expect(matchingMix(JSON.parse(JSON.stringify(beide)))?.id).toBe("m2")
    for (const s of [setMasterGain(beide, 1), setReturn(beide, "reverb", { length_s: 1 }), setGroupGain(beide, "g1", 1), setSend(beide, T1, "echo", 0)]) expect(matchingMix(s)).toBeUndefined()
    expect(matchingMix({ ...beide, title: "anders" })?.id).toBe("m2")
  })
  it("ausgeschriebene Grundstellungen sind keine Änderung", () => {
    const s = { ...song, returns: {}, tracks: song.tracks.map((t) => ({ ...t, effects: {} })), groups: song.groups!.map((g) => ({ ...g, gain_db: 0, sends: {} })) }
    const mit = saveMix(s, "A", WANN)
    expect(mit.mixes![0].tracks.t1).toEqual({}); expect(matchingMix(mit)?.id).toBe("m1"); expect(applyMix(mit, "m1")).toBe(mit)
  })
  it("mixNow und applySnapshot: Der ungespeicherte Mix überlebt das Vergleichen", () => {
    const jetzt = setMasterGain(beide, -7.5)
    const lose = mixNow(jetzt)
    const zurueck = applySnapshot(applyMix(applyMix(jetzt, "m1"), "m2"), lose)
    expect(zurueck).toEqual(jetzt); expect(applySnapshot(jetzt, lose)).toBe(jetzt); expect(jetzt.mixes).toBe(beide.mixes)
  })
  it("Unbekannte Spuren und Gruppen bleiben, wie sie sind, gelöschte kommen nicht zurück", () => {
    const neu = { ...spur("t9", "g9"), gain_db: 3 } as AudioTrack
    const s = { ...beide, tracks: [beide.tracks[0], neu], groups: [...beide.groups!, { ...song.groups![0], id: "g9", gain_db: 2 }] }
    const n = applyMix(s, "m1")
    expect(n.tracks.map((t) => t.id)).toEqual(["t1", "t9"]); expect(n.tracks[1]).toBe(neu); expect(n.groups![1]).toBe(s.groups[1]); expect(n.tracks[0].gain_db).toBe(0)
    expect(matchingMix(n)?.id).toBe("m1")
    const { groups: _, ...ohne } = { ...beide, tracks: [neu] }
    expect("groups" in applyMix(ohne, "m1")).toBe(false)
  })
  it("Seitenkette auf eine Spur, die es nicht mehr gibt: kommt mit und ruht", () => {
    const s = { ...applyMix(beide, "m1"), tracks: song.tracks.slice(0, 2) }
    const n = applyMix(s, "m2")
    expect(n.tracks[0].sidechain).toMatchObject({ on: true, source: "t3" }); expect(isSong(n)).toBe(true)
  })
  it("Namen, Blöcke und Gruppen gehören nicht zum Mix", () => {
    const s = { ...beide, tracks: [beide.tracks[2], { ...beide.tracks[0], name: "neu", color: "#ff0000" }], groups: [{ ...beide.groups![0], name: "neu" }] } as Song
    const n = applyMix(s, "m1")
    expect(n.tracks.map((t) => [t.id, t.name, t.color, t.group])).toEqual([["t3", "t3", null, undefined], ["t1", "neu", "#ff0000", "g1"]]); expect(n.groups![0].name).toBe("neu")
  })
})

it("Grenzen: Zahl der Stände und Punkte aller Stände, mit eigener Meldung", () => {
  let s = song
  for (let i = 0; i < LIMITS.mixes; i++) s = saveMix(s, `${i}`, WANN)
  expect(() => saveMix(s, "zu viel")).toThrow(/^Mehr als 32 Mix-Stände/)
  expect(overwriteMix(setMasterGain(s, 1), "m1").mixes!.length).toBe(LIMITS.mixes)
  let k: Song = { ...song, master: { ...song.master, automation: kurve(10_000) } }
  for (let i = 0; i < 10; i++) k = saveMix(k, `${i}`, WANN)
  let fehler: unknown
  try { saveMix(k, "zu viel") } catch (e) { fehler = e }
  expect(fehler).toBeInstanceOf(EditError); expect((fehler as EditError).code).toBe("mix_points"); expect((fehler as EditError).limit).toBe(100_000)
})
