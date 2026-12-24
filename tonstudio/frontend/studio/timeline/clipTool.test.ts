// Audio-Clips mit der Maus, über das Menü und im Verlauf, ohne Browser. Blöcke prüft blocks.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { AudioTrack, Song } from "../../types"
import { peakBetween, waveLevels } from "../beat/waveData"
import { clearNotice, useEditNotice } from "../blockActions"
import { runChosen } from "../chosenActions"
import { canClip, runClipAction } from "../clipActions"
import { position } from "../player"
import { select, selected } from "../selection"
import { useStudio } from "../store"
import { TimelineController } from "./controller"
import { hitBlock } from "./hit"
import { ROW_PITCH } from "./layout"
import { buildScene } from "./scene"

const clip = (id: string, t_start: number, src_end = 4, src_start = 0) => ({ id, source_rel: "a.wav", t_start, src_start, src_end, gain_db: 0, fade_in: 0, fade_out: 0 })
const spur = (id: string, ...clips: object[]) => ({ id, kind: "audio", name: id, color: null, mute: false, solo: false, clips, sends: {}, automation: [] })
/** 120 BPM: Ein Takt sind 2 Sekunden. Zeile 0: k1 von 2 bis 6 s, Zeile 1: MIDI mit b1, Zeile 2: k2 */
const lied = () => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], master: {}, score: {},
  patterns: { p: { name: "M", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [], events: [] } },
  tracks: [spur("a", clip("k1", 2)), { id: "m", kind: "midi", name: "m", transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, parts: [{ id: "b1", pattern_id: "p", tick_start: 1920, length: 1920, offset: 0, mute: false }] }, spur("b", clip("k2", 10))],
}) as unknown as Song
const s = () => useStudio.getState()
const clips = (i: number) => (s().song!.tracks[i] as AudioTrack).clips
const frei = { ctrl: false, shift: false, alt: false }
let z: TimelineController
const mitte = 40
/** 0,1 Pixel je Tick: Eine Sekunde ist 96 Pixel breit. `y` zählt in der Zeile. */
const ziehen = (von: [number, number, number?], nach: [number, number, number?], taste = {}) => {
  const h = { ...frei, ...taste }, y = ([, i, d = mitte]: [number, number, number?]) => i * ROW_PITCH + d
  z.blocks.down(von[0], y(von), h); z.blocks.move((von[0] + nach[0]) / 2, y(nach), h); z.blocks.move(nach[0], y(nach), h)
}
const los = () => { z.blocks.up(); z.scene = buildScene(s().song!) }
const schritt = () => [s().past.length, s().past.at(-1)?.label]

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  z = new TimelineController(); z.view = { scale: 0.1, scroll: 0, width: 2000 }; z.scene = buildScene(s().song!); z.setSnap("beat" as never)
  z.durationOf = () => 5; select([])
})

describe("Audio-Clips mit der Maus", () => {
  it("ziehen rastet ein, Alt nicht, ein Schritt, rückgängig und Abbruch bringen alles zurück", () => {
    const vorher = s().song!
    ziehen([300, 0], [340, 0]); los(); expect(clips(0)[0].t_start).toBeCloseTo(2.5); expect(schritt()).toEqual([1, "clip_move"]); expect([...selected()]).toEqual(["k1"])
    s().undo(); expect(s().song!.tracks).toEqual(vorher.tracks); z.scene = buildScene(s().song!)
    ziehen([300, 0], [340, 0], { alt: true }); los(); expect(clips(0)[0].t_start).toBeCloseTo(2 + 40 / 96, 2)
    const now = s().song; ziehen([400, 0], [600, 0]); expect(z.blocks.cancel()).toBe(true); expect(s().song).toBe(now)
  })
  it("auf eine andere Audiospur, über der MIDI-Spur dazwischen gilt die nächste; nie vor den Anfang", () => {
    ziehen([300, 0], [300, 2]); los(); expect([clips(0).length, clips(2).map((c) => [c.id, c.t_start])]).toEqual([0, [["k2", 10], ["k1", 2]]])
    ziehen([300, 2], [-500, 2]); los(); expect(clips(2)[1].t_start).toBe(0)
  })
  it("Strg legt eine Kopie an, sie ist danach gewählt", () => {
    ziehen([300, 0], [684, 0], { ctrl: true }); los(); expect(clips(0).map((c) => c.t_start)).toEqual([2, 6]); expect(schritt()).toEqual([1, "clip_copy"]); expect([...selected()]).toEqual([clips(0)[1].id])
  })
  it("Ränder kürzen und ziehen auf, höchstens bis zum Ende der Datei", () => {
    ziehen([194, 0], [242, 0]); los(); expect(clips(0)[0]).toMatchObject({ t_start: 2.5, src_start: 0.5, src_end: 4 }); expect(schritt()).toEqual([1, "clip_trim"])
    ziehen([574, 0], [900, 0]); los(); expect(clips(0)[0].src_end).toBe(5)
    ziehen([668, 0], [100, 0]); los(); expect(clips(0)[0].src_end - clips(0)[0].src_start).toBeCloseTo(0.05)
  })
  it("Griffe oben an den Ecken ziehen die Blenden", () => {
    ziehen([196, 0, 4], [292, 0, 4]); los(); expect(clips(0)[0].fade_in).toBeCloseTo(1); expect(schritt()).toEqual([1, "clip_fade"])
    ziehen([572, 0, 4], [100, 0, 30]); los(); expect(clips(0)[0]).toMatchObject({ t_start: 2, src_end: 4 }); expect(clips(0)[0].fade_out).toBeCloseTo(3)
    expect(hitBlock(z.scene!, z.view, 288, 4)?.zone).toBe("fadeIn"); expect(hitBlock(z.scene!, z.view, 288, 30)?.zone).toBe("body")
  })
  it("Block und Clip zusammen: beide gehen gleich weit und halten zusammen am Anfang", () => {
    select(["k1", "b1"]); ziehen([300, 0], [-900, 0]); los()
    expect([clips(0)[0].t_start, (s().song!.tracks[1] as unknown as { parts: { tick_start: number }[] }).parts[0].tick_start]).toEqual([0, 0]); expect(schritt()).toEqual([1, "move"])
  })
})

describe("Befehle für das Menü und später die Tasten", () => {
  const tick = 3 * 960          // 3 Sekunden
  it("teilen, kleben, blenden, kürzen, lauter: je ein Schritt an der richtigen Stelle", () => {
    select(["k1"]); expect(canClip(s().song!, "glue", tick)).toBe(false); expect(canClip(s().song!, "split", 0)).toBe(false)
    runClipAction("split", tick); expect(clips(0).map((c) => [c.t_start, c.src_start, c.src_end])).toEqual([[2, 0, 1], [3, 1, 4]]); expect(schritt()).toEqual([1, "clip_split"])
    select(clips(0).map((c) => c.id)); runClipAction("glue", tick); expect(clips(0)).toEqual([clip("k1", 2)])
    runClipAction("fade_in", tick); runClipAction("fade_out", 5 * 960); expect(clips(0)[0]).toMatchObject({ fade_in: 1, fade_out: 1 }); runClipAction("fade_none", 0); expect(clips(0)).toEqual([clip("k1", 2)])
    runClipAction("trim_start", tick); runClipAction("trim_end", 5 * 960); runClipAction("quieter", 0); expect(clips(0)[0]).toMatchObject({ t_start: 3, src_start: 1, src_end: 3, gain_db: -1 })
  })
  it("ausschneiden und einfügen auf derselben Spur, löschen lässt Blöcke stehen", () => {
    select(["k2", "b1"]); runClipAction("cut", 0); expect(clips(2)).toEqual([]); expect([...selected()]).toEqual(["b1"])
    runClipAction("paste", tick); expect(clips(2)).toMatchObject([{ t_start: 3, src_end: 4 }]); expect([...selected()]).toEqual([clips(2)[0].id])
    runClipAction("delete", 0); expect(clips(2)).toEqual([]); expect((s().song!.tracks[1] as unknown as { parts: object[] }).parts.length).toBe(1)
  })
})

describe("Tasten für die ganze Auswahl", () => {
  const teile = () => (s().song!.tracks[1] as unknown as { parts: { id: string; tick_start: number }[] }).parts
  it("nur Clips: dieselben Tasten, Unmögliches ändert nichts", () => {
    select(["k1"]); runChosen("split", 3 * 960); expect(clips(0).length).toBe(2); expect(schritt()).toEqual([1, "clip_split"])
    runChosen("mute", 0); runChosen("release", 0); expect(schritt()[0]).toBe(1)
    select(["k1"]); runChosen("delete", 0); expect(clips(0).length).toBe(1); expect(schritt()).toEqual([2, "clip_delete"])
  })
  it("Block und Clip zusammen: ein Schritt, die Kopien sind ausgewählt", () => {
    select(["k1", "b1"]); runChosen("double", 0); expect([clips(0).length, teile().length, schritt()[0]]).toEqual([2, 2, 1])
    expect(selected().size).toBe(2); expect(selected().has("k1") || selected().has("b1")).toBe(false)
    runChosen("delete", 0); expect([clips(0).length, teile().length, schritt()[0]]).toEqual([1, 1, 2]); s().undo(); expect([clips(0).length, teile().length]).toEqual([2, 2])
  })
  it("beides ausschneiden und einfügen: der Abstand bleibt, auch beim zweiten Mal", () => {
    const abstand = clips(0)[0].t_start - teile()[0].tick_start / 960
    select(["k1", "b1"]); runChosen("cut", 0); expect([clips(0).length, teile().length, schritt()[0]]).toEqual([0, 0, 1])
    runChosen("paste", 8 * 960); expect(schritt()[0]).toBe(2); expect(selected().size).toBe(2)
    expect(Math.min(clips(0)[0].t_start, teile()[0].tick_start / 960)).toBeCloseTo(8); expect(clips(0)[0].t_start - teile()[0].tick_start / 960).toBeCloseTo(abstand)
    runChosen("paste", position()); expect([clips(0).length, teile().length]).toEqual([2, 2]); expect(Math.min(clips(0)[1].t_start, teile()[1].tick_start / 960)).toBeCloseTo(clips(0)[0].t_start + 4, 1)
  })
  it("eingefrorene Spur dabei: nichts ändert sich, die Meldung bleibt stehen", () => {
    s().change("x", (x) => ({ ...x, tracks: x.tracks.map((t) => (t.kind === "midi" ? { ...t, frozen: true } : t)) })); const vorher = s().song, n = schritt()[0]
    for (const befehl of ["delete", "cut", "double", "ghost"] as const) {
      select(["k1", "b1"]); clearNotice(); runChosen(befehl, 0); expect(s().song, befehl).toBe(vorher)
      expect(useEditNotice.getState(), befehl).toMatchObject({ hint: "frozen", trackId: "m" }); expect([...selected()].sort()).toEqual(["b1", "k1"])
    }
    expect(schritt()[0]).toBe(n); select(["k1"]); runChosen("delete", 0); expect(clips(0)).toEqual([])
  })
  it("einfügen ganz oder gar nicht: ohne Audiospur oder mit zu vielen Clips kommt nichts, und es steht da", async () => {
    select(["k1", "b1"]); runChosen("copy", 0); const voll = clips(0)[0]
    s().change("x", (x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === "a" ? { ...t, clips: Array.from({ length: 4999 }, (_, i) => ({ ...voll, id: `v${i}` })) } : t)) as Song["tracks"] })); let vorher = s().song
    clearNotice(); runChosen("paste", 0); expect(s().song).toBe(vorher); expect(useEditNotice.getState().error).toMatchObject({ code: "clips" })
    useStudio.setState({ status: "saved", song: null }); await s().adopt("p1", { ...lied(), id: "s2", tracks: lied().tracks.filter((t) => t.kind === "midi") } as Song); vorher = s().song; expect(vorher!.id).toBe("s2")
    clearNotice(); runChosen("paste", 0); expect(s().song).toBe(vorher); expect(useEditNotice.getState().hint).toBe("paste_audio")
  })
  it("verdoppeln: Blöcke und Clips behalten ihren Abstand", () => {
    const vorher = clips(0)[0].t_start - teile()[0].tick_start / 960
    select(["k1", "b1"]); runChosen("double", 0); expect(clips(0)[1].t_start - teile()[1].tick_start / 960).toBeCloseTo(vorher)
    expect(Math.min(clips(0)[1].t_start, teile()[1].tick_start / 960)).toBeCloseTo(Math.max(clips(0)[0].t_start + 4, 0))
  })
  it("mit Strg senkrecht gezogen: nur was sich bewegt, wird kopiert", () => {
    select(["k1", "b1"]); ziehen([300, 0], [300, 2], { ctrl: true }); los(); expect([clips(0).length, clips(2).length, teile().length]).toEqual([1, 2, 1])
  })
  it("Clips nur kopiert: Blöcke von vorher sind nicht mehr in der Zwischenablage", () => {
    select(["b1"]); runChosen("copy", 0); select(["k2"]); runChosen("copy", 0); runChosen("paste", 0); expect([clips(2).length, teile().length]).toEqual([2, 1])
    select(["b1"]); runChosen("copy", 0); runChosen("paste", 9600); expect([clips(2).length, teile().length]).toEqual([2, 2])
  })
})

it("Wellenform: Jede Stufe findet dieselbe Spitze, in Stücken gerechnet", async () => {
  const daten = new Float32Array(48000 * 4); daten[100_000] = -0.8; daten[5000] = 0.3
  let pausen = 0
  const w = await waveLevels({ length: daten.length, duration: 4, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => daten } as never, async () => { pausen++ })
  expect(w.levels.length).toBeGreaterThan(2); expect(pausen).toBeGreaterThanOrEqual(0)
  const stelle = 100_000 / 48000
  for (const breite of [0.002, 0.02, 0.2, 2]) { expect(peakBetween(w, stelle - breite / 2, stelle + breite / 2)).toBeCloseTo(0.8); expect(peakBetween(w, 3.9 - Math.min(breite, 1), 3.9)).toBe(0) }
  expect(peakBetween(w, 0, 0.5)).toBeCloseTo(0.3); expect(peakBetween(w, 9, 10)).toBe(0)
})
