// Gruppen rechnen. Nach jedem Befehl gilt die Ordnung: Spuren beieinander, keine leeren Gruppen, der Server nähme den Song.
import { describe, expect, it } from "vitest"
import { SongEventCache } from "../engine/songEvents"
import type { MidiTrack, Pattern, Song } from "../types"
import {
  addedGroups, deleteGroup, duplicateGroup, groupTracks, joinGroup, leaveGroup, moveGroup, releaseGroup, renameGroup, setGroupColor, stepGroup, stepTrack,
  setGroupGain, setGroupPan, setMasterGain, toggleGroupMute, toggleGroupSolo,
} from "./groups"
import { LIMITS } from "./limits"
import { addTrack, deleteTrack, duplicateTrack, moveTrack } from "./tracks"

const P: Pattern = { name: "P", kind: "notes", length: 960, grid: { steps: 16, swing: 0 }, notes: [[0, 400, 60, 100]], events: [] }
const leer = {
  title: "T", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  chords: [], sections: [], patterns: { p: P }, tracks: [], lyrics: { ref: null }, score: { ref: null },
} as unknown as Song
/** „a (b c) d“: Klammern sind Gruppen g1, g2 … Jede Spur hat einen Block mit dem gemeinsamen Pattern. */
function lied(plan: string): Song {
  let s = leer
  let group: string | undefined
  const groups: string[] = []
  for (const z of plan.replaceAll(" ", "")) {
    if (z === "(") groups.push(group = `g${groups.length + 1}`)
    else if (z === ")") group = undefined
    else {
      s = addTrack(s, { kind: "midi", name: z })
      const t = { ...s.tracks.at(-1), id: z, parts: [{ id: `b-${z}`, pattern_id: "p", tick_start: 0, length: 960, offset: 0, mute: false }], ...(group && { group }) } as MidiTrack
      s = { ...s, tracks: [...s.tracks.slice(0, -1), t] }
    }
  }
  return groups.length === 0 ? s : { ...s, groups: groups.map((id) => ({ id, name: id, color: null, mute: false, solo: false })) }
}
/** Umkehrung von `lied`, prüft nebenbei die Ordnung */
function plan(s: Song): string {
  const runs = s.tracks.map((t) => t.group).filter((g, i, all) => g !== undefined && g !== all[i - 1])
  expect(new Set(runs).size).toBe(runs.length)
  expect(runs.slice().sort()).toEqual((s.groups ?? []).map((g) => g.id).sort())
  if (s.groups) expect(s.groups.length).toBeGreaterThan(0)
  else expect("groups" in s).toBe(false)
  for (const t of s.tracks) if (t.group === undefined) expect("group" in t).toBe(false)
  return s.tracks.map((t, i) => {
    const [vor, nach] = [s.tracks[i - 1]?.group, s.tracks[i + 1]?.group]
    return `${t.group !== undefined && t.group !== vor ? "(" : ""}${t.name}${t.group !== undefined && t.group !== nach ? ")" : ""}`
  }).join(" ")
}
const NICHTS = new Set<string>()

describe("Gruppen", () => {
  it("anlegen: an der Stelle der obersten Spur, aus anderen Gruppen heraus, nie mitten hinein", () => {
    const s = lied("a b c d")
    const n = groupTracks(s, ["d", "b"], "Rhythmus")
    expect([plan(n), n.groups, addedGroups(s, n)]).toEqual(["a (b d) c", [{ id: "g1", name: "Rhythmus", color: null, mute: false, solo: false }], ["g1"]])
    expect(n.tracks[0]).toBe(s.tracks[0])
    expect(plan(groupTracks(lied("(a b c) d"), ["b", "d"], "x"))).toBe("(a c) (b d)")
    expect(plan(groupTracks(lied("(a b) c"), ["a", "b", "c"], "x"))).toBe("(a b c)")
    expect(groupTracks(s, ["fehlt"], "x")).toBe(s)
  })
  it("umbenennen, färben, stumm, solo; ohne Wirkung derselbe Song", () => {
    const s = lied("(a b) c")
    expect(renameGroup(s, "g1", "x".repeat(130)).groups![0].name).toHaveLength(120)
    expect(setGroupColor(s, "g1", "#ff0000").groups![0].color).toBe("#ff0000")
    expect([toggleGroupMute(s, "g1").groups![0].mute, toggleGroupSolo(s, "g1").groups![0].solo]).toEqual([true, true])
    expect(toggleGroupMute(s, "g1").tracks).toBe(s.tracks)
    for (const n of [renameGroup(s, "g1", "g1"), renameGroup(s, "g9", "x"), setGroupColor(s, "g1", "rot"), setGroupColor(s, "g1", null), toggleGroupMute(s, "g9"), toggleGroupSolo(s, "g9"),
      releaseGroup(s, "g9"), deleteGroup(s, "g9"), duplicateGroup(s, "g9"), moveGroup(s, "g9", 0), moveGroup(s, "g1", 0), moveGroup(s, "g1", NaN), stepGroup(s, "g1", -1), stepGroup(s, "g9", 1),
      joinGroup(s, ["a"], "g1"), joinGroup(s, ["c"], "g9"), leaveGroup(s, ["c"]), stepTrack(s, "fehlt", 1, NICHTS), stepTrack(s, "c", 1, NICHTS), moveTrack(s, "c", 0, "g9")]) expect(n).toBe(s)
  })
  it("auflösen lässt die Spuren stehen, ohne Gruppen verschwindet das Feld", () => {
    expect(plan(releaseGroup(lied("a (b c) (d)"), "g1"))).toBe("a b c (d)")
    expect(plan(releaseGroup(lied("(a b)"), "g1"))).toBe("a b")
  })
  it("Spuren hinein und heraus", () => {
    expect(plan(joinGroup(lied("a (b c) (d) e"), ["e", "a", "b"], "g1"))).toBe("(b c a e) (d)")
    expect(plan(joinGroup(lied("(a b) (c)"), ["c"], "g1"))).toBe("(a b c)")
    expect(plan(leaveGroup(lied("(a b c) d"), ["a", "b"]))).toBe("(c) a b d")
    expect(plan(leaveGroup(lied("(a b) d"), ["b", "a"]))).toBe("a b d")
  })
  it("Spur an einen Platz: mit Gruppe hinein, ohne nie mitten in eine", () => {
    const s = lied("a (b c) d")
    expect([plan(moveTrack(s, "a", 1, "g1")), plan(moveTrack(s, "a", 1)), plan(moveTrack(s, "d", 0, "g1")), plan(moveTrack(s, "c", 1, "g1"))])
      .toEqual(["(b a c) d", "(b c) a d", "a (b c d)", "a (c b) d"])
    expect(plan(moveTrack(s, "b", 2, "g1"))).toBe("a (c b) d")
    expect(plan(deleteTrack(lied("(a) b"), "a"))).toBe("b")
    expect(plan(duplicateTrack(s, "b"))).toBe("a (b b 2 c) d")
    expect(plan(addTrack(s, { kind: "midi", name: "n", index: 2 }))).toBe("a (b c) n d")
  })
  it("Spur schrittweise durch die Liste und zurück", () => {
    const lauf = (start: string, id: string, by: 1 | -1, folded = NICHTS) => {
      const out = [start]
      for (let s = lied(start), n = stepTrack(s, id, by, folded); n !== s; s = n, n = stepTrack(s, id, by, folded)) out.push(plan(n))
      return out
    }
    const runter = ["x (a b) c", "(x a b) c", "(a x b) c", "(a b x) c", "(a b) x c", "(a b) c x"]
    expect(lauf(runter[0], "x", 1)).toEqual(runter)
    expect(lauf(runter[5], "x", -1)).toEqual([...runter].reverse())
    expect(lauf("x (a b) c", "x", 1, new Set(["g1"]))).toEqual(["x (a b) c", "(a b) x c", "(a b) c x"])
    expect(lauf("c (a b) x", "x", -1, new Set(["g1"]))).toEqual(["c (a b) x", "c x (a b)", "x c (a b)"])
  })
  it("Gruppe als Ganzes verschieben, über andere Gruppen hinweg", () => {
    const s = lied("a (b c) (d e) f")
    expect(plan(stepGroup(s, "g1", 1))).toBe("a (d e) (b c) f")
    expect(plan(stepGroup(s, "g2", -1))).toBe("a (d e) (b c) f")
    expect(plan(stepGroup(s, "g1", -1))).toBe("(b c) a (d e) f")
    expect(plan(stepGroup(s, "g2", 1))).toBe("a (b c) f (d e)")
    // Mitten in der anderen Gruppe gilt der Platz dahinter
    expect(plan(moveGroup(s, "g1", 2))).toBe("a (d e) (b c) f")
    expect(plan(moveGroup(s, "g2", 99))).toBe("a (b c) f (d e)")
  })
  it("duplizieren: klingt gleich, eigene Patterns, was sich Spuren teilen, teilen sich auch die Kopien", () => {
    const s = toggleGroupMute(lied("(a b) c"), "g1")
    const n = duplicateGroup(s, "g1")
    expect([plan(n), n.groups!.map((g) => [g.id, g.name, g.mute])]).toEqual(["(a b) (a 2 b 2) c", [["g1", "g1", true], ["g2", "g1 2", true]]])
    const muster = (x: Song) => x.tracks.map((t) => (t as MidiTrack).parts[0].pattern_id)
    expect([muster(n), muster(duplicateGroup(s, "g1", true))]).toEqual([["p", "p", "p1", "p1", "p"], ["p", "p", "p", "p", "p"]])
    const ids = n.tracks.flatMap((t) => [t.id, (t as MidiTrack).parts[0].id])
    expect(new Set(ids).size).toBe(ids.length)
    const klang = (x: Song, i: number) => new SongEventCache().read(x).tracks[i].events
    expect(klang(n, 2)).toEqual(klang(s, 0))
  })
  it("löschen nimmt die Spuren mit, zu viele Spuren werden abgelehnt", () => {
    expect(plan(deleteGroup(lied("a (b c) d"), "g1"))).toBe("a d")
    let s = lied("(a b) c")
    while (s.tracks.length < LIMITS.tracks - 1) s = addTrack(s, { kind: "midi" })
    expect(() => duplicateGroup(s, "g1")).toThrow("64 Spuren")
  })
})

describe("Mischen", () => {
  it("Lautstärke und Panorama der Gruppe: begrenzt, gerundet, in Grundstellung fehlt das Feld; Spuren bleiben dieselben", () => {
    const s = lied("(a b) c"), n = setGroupPan(setGroupGain(s, "g1", -7.04), "g1", 0.333)
    expect([n.groups![0].gain_db, n.groups![0].pan, n.tracks === s.tracks]).toEqual([-7, 0.33, true])
    expect([setGroupGain(s, "g1", 99).groups![0].gain_db, setGroupPan(s, "g1", -9).groups![0].pan]).toEqual([24, -1])
    expect(setGroupPan(setGroupGain(n, "g1", 0), "g1", -0.001).groups).toEqual(s.groups)
    for (const x of [setGroupGain(s, "g1", 0), setGroupGain(s, "g9", 3), setGroupGain(s, "g1", NaN), setGroupPan(s, "g1", NaN)]) expect(x).toBe(s)
  })
  it("Summe", () => {
    const s = { ...lied("a"), master: { gain_db: 0, loudness_lufs: -14 } }
    expect(setMasterGain(s, -6.26).master).toEqual({ gain_db: -6.3, loudness_lufs: -14 })
    for (const x of [setMasterGain(s, 0), setMasterGain(s, NaN)]) expect(x).toBe(s)
  })
})
