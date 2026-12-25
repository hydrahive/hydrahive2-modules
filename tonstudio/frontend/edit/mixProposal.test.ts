// Vorgeschlagenen Mix übernehmen: nur die genannten Regler, abgelegt wie von Hand am Mischpult.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { frozenTouched, setGain, toggleFrozen, toggleSolo } from "../studio/trackEdits"
import type { Song } from "../types"
import { addCurve, knobValue } from "./automation"
import { setEffect, setSend, type Channel } from "./effects"
import { EditError, editErrorText } from "./errors"
import { groupTracks, setGroupGain, setLoudnessTarget, toggleGroupSolo } from "./groups"
import { isMix, mixProblem, movedSince, withMixProposal, type MixChange, type MixControl, type MixProposal } from "./mixProposal"
import { addTrack, deleteTrack } from "./tracks"

const leer = {
  id: "s", title: "T", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {}, tracks: [],
  lyrics: { ref: null }, score: { ref: null }, master: { gain_db: 0, loudness_lufs: -14 },
} as unknown as Song
const T1: Channel = { kind: "track", id: "t1" }, G1: Channel = { kind: "group", id: "g1" }
/** t1 mit Effekt, Hall, Solo und Automation, t2 und t3 in Gruppe g1 mit Hall, t4 Audio */
function lied(): Song {
  let s = (["midi", "midi", "drums", "audio"] as const).reduce((x, kind) => addTrack(x, { kind, name: kind }), leer)
  s = groupTracks(s, ["t2", "t3"], "G")
  s = setSend(setSend(setEffect(s, T1, "compressor", { on: true }), T1, "reverb", 0.3), G1, "reverb", 0.2)
  return setLoudnessTarget(toggleGroupSolo(toggleSolo(addCurve(setGain(s, "t1", -3), T1, "gain_db"), "t1"), "g1"), -10)
}
const zug = (kind: "track" | "group", id: string, werte: Partial<Record<MixControl, [unknown, unknown]>>): MixChange =>
  ({ kind, id, values: Object.fromEntries(Object.entries(werte).map(([k, [before, after]]) => [k, { before, after }])) })
const summe = (before: number, after: number): MixChange => ({ kind: "master", id: null, values: { gain_db: { before, after } } })
const vorschlag = (...changes: MixChange[]): MixProposal => ({
  id: "v", state: "open", kind: "mix", title: "Luft", reason: "", song_version: 1, changes, updated_at: "", origin: { agent_id: "", agent: "", session_id: "", user: "", created_at: "" },
})
const ALLES = [
  zug("track", "t1", { gain_db: [-3, -6], pan: [0, 0.25], "sends.reverb": [0.3, 0], "sends.echo": [0, 0.5], mute: [false, true] }),
  zug("group", "g1", { gain_db: [0, -2], pan: [0, -0.5], "sends.reverb": [0.2, 0], mute: [false, true] }), summe(0, 1.5),
]
/** Dieselben Regler zurück auf den Stand vorher */
const zurueck = (changes: MixChange[]) => changes.map((c) => ({
  ...c, values: Object.fromEntries(Object.entries(c.values).map(([k, v]) => [k, { before: v.after, after: v.before }])),
}) as MixChange)
const spur = (s: Song, id: string) => s.tracks.find((t) => t.id === id)!

describe("Vorgeschlagener Mix", () => {
  it("setzt genau die genannten Regler, alles andere bleibt dasselbe Objekt", () => {
    const s = lied(), n = withMixProposal(s, vorschlag(...ALLES)), alt = spur(s, "t1"), neu = spur(n, "t1")
    expect(neu).toEqual({ ...alt, gain_db: -6, pan: 0.25, sends: { echo: 0.5 }, mute: true })
    expect([neu.effects === alt.effects, neu.automation === alt.automation, neu.solo, neu.automation.length, neu.effects?.compressor?.on]).toEqual([true, true, true, 1, true])
    const { sends: _, ...gruppe } = s.groups![0]
    expect(n.groups![0]).toEqual({ ...gruppe, gain_db: -2, pan: -0.5, mute: true })
    expect(n.master).toEqual({ gain_db: 1.5, loudness_lufs: -10 })
    expect(s.tracks.slice(1).every((t, i) => t === n.tracks[i + 1]) && n.patterns === s.patterns && n.tempo_map === s.tempo_map).toBe(true)
  })
  it("ein einzelner Regler lässt auch die anderen Kanalzüge und die Summe in Ruhe", () => {
    const s = lied(), n = withMixProposal(s, vorschlag(zug("track", "t4", { pan: [0, 1] })))
    expect([n.groups === s.groups, n.master === s.master, n.tracks.filter((t, i) => t !== s.tracks[i]).map((t) => t.id)]).toEqual([true, true, ["t4"]])
    const m = withMixProposal(s, vorschlag(summe(0, -1)))
    expect([m.tracks === s.tracks, m.groups === s.groups, m.master.gain_db]).toEqual([true, true, -1])
  })
  it("Grundstellungen fehlen an der Gruppe und stehen an der Spur: Hin und zurück ergibt denselben Song", () => {
    const s = lied(), n = withMixProposal(s, vorschlag(...ALLES))
    expect(withMixProposal(n, vorschlag(...zurueck(ALLES)))).toEqual(s)
    const ohne = withMixProposal(s, vorschlag(zug("group", "g1", { "sends.reverb": [0.2, 0] })))
    expect(["gain_db", "pan", "sends"].filter((feld) => feld in ohne.groups![0])).toEqual([])
    expect(spur(withMixProposal(s, vorschlag(zug("track", "t1", { "sends.reverb": [0.3, 0] }))), "t1").sends).toEqual({})
  })
  it("steht schon alles so, kommt derselbe Song zurück", () => {
    const n = withMixProposal(lied(), vorschlag(...ALLES))
    expect(withMixProposal(n, vorschlag(...ALLES))).toBe(n)
  })
  it("rundet wie der Server", () => {
    const faelle = JSON.parse(readFileSync(join(__dirname, "../../tests/mix_rounding.json"), "utf8")) as [MixControl, number | boolean, number | boolean][]
    for (const [regler, wert, abgelegt] of faelle) {
      for (const ziel of [T1, G1]) {
        const n = withMixProposal(lied(), vorschlag(zug(ziel.kind, ziel.id, { [regler]: [null, wert] })))
        const steht = regler === "mute" ? (ziel === T1 ? spur(n, "t1") : n.groups![0]).mute : knobValue(n, ziel, regler)
        expect([regler, wert, steht]).toEqual([regler, wert, abgelegt])
      }
    }
  })
  it("eingefrorene Spuren lassen sich mischen wie am Mischpult", () => {
    const s = toggleFrozen(lied(), "t1"), n = withMixProposal(s, vorschlag(...ALLES))
    expect([spur(n, "t1").gain_db, frozenTouched(s, n)]).toEqual([-6, undefined])
  })
})

describe("Der Song hat sich geändert", () => {
  const code = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof EditError ? e.code : e } return "ging" }
  it("fehlt eine Spur oder Gruppe, ändert sich nichts, und der Grund steht in beiden Sprachen da", () => {
    const s = lied(), v = vorschlag(...ALLES), ohneSpur = deleteTrack(s, "t1"), ohneGruppe = deleteTrack(deleteTrack(s, "t2"), "t3")
    expect([ohneSpur, ohneGruppe, { ...s, groups: undefined }].map((x) => [code(() => withMixProposal(x, v)), mixProblem(x, v)?.code])).toEqual(Array(3).fill(["proposal_channel", "proposal_channel"]))
    expect(mixProblem(s, v)).toBeNull()
    const fehler = new EditError("proposal_channel", 0)
    expect([editErrorText(fehler, "de"), editErrorText(fehler, "en")]).toEqual([expect.stringContaining("Gruppe"), expect.stringContaining("group")])
  })
  it("nennt die Regler, die nicht mehr auf dem Stand beim Ablegen stehen", () => {
    const s = lied(), v = vorschlag(...ALLES)
    expect(movedSince(s, v)).toEqual([])
    const anders = setSend(setGroupGain(setGain(s, "t1", -4), "g1", 3), G1, "echo", 1)
    expect(movedSince(anders, v).map(({ change, control, before, now }) => [change.id, control, before, now])).toEqual([["t1", "gain_db", -3, -4], ["g1", "gain_db", 0, 3]])
    expect(movedSince(withMixProposal(s, v), v)).toHaveLength(10)
    expect(movedSince(deleteTrack(s, "t1"), v)).toEqual([])
  })
  it("erkennt die Art", () => {
    expect([isMix(vorschlag()), isMix({ kind: "lyrics" }), isMix({ kind: "bass" })]).toEqual([true, false, false])
  })
})
