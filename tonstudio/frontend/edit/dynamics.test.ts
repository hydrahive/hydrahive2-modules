import { describe, expect, it } from "vitest"
import type { Song } from "../types"
import { applySidechainPreset, limiterOf, resetLimiter, resetSidechain, setLimiter, setSidechain, SIDECHAIN_PRESETS, sidechainOf, switchLimiter, switchSidechain } from "./dynamics"
import { LIMITER, SIDECHAIN } from "./dynamicsModel"
import type { Channel } from "./effects"
import { deleteGroup, duplicateGroup } from "./groups"
import { addTrack, deleteTrack, duplicateTrack } from "./tracks"

const spur = (id: string, group?: string) => ({ id, name: id, kind: "midi", parts: [], sends: {}, ...(group && { group }) })
const song = {
  tracks: [spur("t1", "g1"), spur("t2", "g1"), spur("t3"), spur("t4")], groups: [{ id: "g1", name: "G" }], patterns: {}, sections: [], chords: [], tempo_map: [], signature_map: [],
  master: { gain_db: 0, loudness_lufs: -14 },
} as unknown as Song
const [B, G]: Channel[] = [{ kind: "track", id: "t2" }, { kind: "group", id: "g1" }]

describe("Seitenkette einstellen", () => {
  it("Spur und Gruppe: Werte begrenzt, Unbrauchbares zählt nicht, ohne Änderung derselbe Song", () => {
    for (const c of [B, G]) {
      const s = setSidechain(song, c, { on: true, source: "t3", pitch: 36, amount_db: 99, attack_ms: 0, release_ms: NaN })
      expect(sidechainOf(s, c)).toEqual({ on: true, source: "t3", pitch: 36, amount_db: 48, attack_ms: 1, release_ms: 200 })
      expect(setSidechain(s, c, { amount_db: 60, source: "weg", pitch: 200 })).toBe(s)
      const zurueck = resetSidechain(s, c)
      expect(zurueck).toEqual(song); expect("sidechain" in (c === B ? zurueck.tracks[1] : zurueck.groups![0])).toBe(false)
    }
    expect(setSidechain(song, { kind: "track", id: "weg" }, { on: true })).toBe(song)
    expect(sidechainOf(song, B)).toBe(SIDECHAIN)
  })
  it("sich selbst löst eine Spur nicht aus, eine Gruppe aber darf auf ihre eigene Spur hören", () => {
    expect(setSidechain(song, B, { source: "t2" })).toBe(song)
    expect(sidechainOf(setSidechain(song, G, { source: "t1" }), G).source).toBe("t1")
  })
  it("ein anderer Auslöser vergisst die Tonhöhe, ausschalten behält alles", () => {
    const s = setSidechain(song, B, { on: true, source: "t1", pitch: 36 })
    expect(sidechainOf(setSidechain(s, B, { source: "t3" }), B).pitch).toBeNull()
    expect(sidechainOf(setSidechain(s, B, { source: "t1" }), B).pitch).toBe(36)
    expect(sidechainOf(switchSidechain(s, B, false), B)).toMatchObject({ on: false, source: "t1", pitch: 36 })
  })
  it("Voreinstellungen schalten ein und lassen Auslöser und Tonhöhe stehen", () => {
    const s = setSidechain(song, B, { source: "t1", pitch: 36 })
    for (const id of Object.keys(SIDECHAIN_PRESETS) as (keyof typeof SIDECHAIN_PRESETS)[]) {
      expect(sidechainOf(applySidechainPreset(s, B, id), B)).toEqual({ on: true, source: "t1", pitch: 36, ...SIDECHAIN_PRESETS[id] })
    }
    expect(applySidechainPreset(s, B, "toString" as never)).toBe(s)
  })
})

describe("Seitenkette beim Umbau der Spuren", () => {
  const s = setSidechain(setSidechain(song, B, { on: true, source: "t1", pitch: 36 }), G, { on: true, source: "t2" })
  it("die Kopie einer Spur hört auf denselben Auslöser", () => {
    expect(duplicateTrack(s, "t2").tracks[2].sidechain).toEqual(s.tracks[1].sidechain)
  })
  it("in der Kopie einer Gruppe hört alles auf die Kopien", () => {
    const k = duplicateGroup(s, "g1")
    expect(k.tracks.map((t) => [t.id, t.sidechain?.source])).toEqual([["t1", undefined], ["t2", "t1"], ["t5", undefined], ["t6", "t5"], ["t3", undefined], ["t4", undefined]])
    expect(k.groups!.map((g) => g.sidechain?.source)).toEqual(["t2", "t6"])
  })
  it("Löschen nimmt den Auslöser weg, eine neue Spur übernimmt seine Rolle nicht", () => {
    const an4 = setSidechain(song, B, { on: true, source: "t4", pitch: 36 }), weg = deleteTrack(an4, "t4")
    expect(weg.tracks[1].sidechain).toEqual({ ...SIDECHAIN, on: true })
    expect(addTrack(weg, { kind: "midi" }).tracks.at(-1)!.id).toBe("t4")
    // Zeigt schon ein Verweis ins Leere, bekommt keine neue Spur diese ID.
    const leer = { ...an4, tracks: an4.tracks.slice(0, 3) }
    expect(addTrack(leer, { kind: "midi" }).tracks.at(-1)!.id).toBe("t5")
    const fremd = setSidechain(song, { kind: "track", id: "t3" }, { on: true, source: "t1" })
    expect(deleteGroup(fremd, "g1").tracks[0].sidechain?.source).toBeNull()
  })
})

it("Limiter: begrenzt, schaltet, setzt zurück, der Zielwert der Lautheit bleibt", () => {
  const s = setLimiter(song, { on: true, ceiling_db: 3, release_ms: 5 })
  expect(s.master).toEqual({ gain_db: 0, loudness_lufs: -14, limiter: { on: true, ceiling_db: 0, release_ms: 10 } })
  expect(limiterOf(switchLimiter(s, false))).toMatchObject({ on: false, ceiling_db: 0 })
  expect(setLimiter(s, { ceiling_db: 1 })).toBe(s)
  expect(resetLimiter(s)).toEqual(song); expect("limiter" in resetLimiter(s).master).toBe(false)
  expect(limiterOf(song)).toBe(LIMITER)
})
