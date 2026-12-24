// Tempo von Audio-Clips bedienen: Eingaben im Inspektor, Menü, Mauszug und der Hinweis, solange gerechnet wird.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { chosenClips, clipEnd, setClipTempo, tempoOf } from "../edit/clips"
import { stepClipTempo } from "../edit/clipTempo"
import type { SampleStore } from "../engine/samples"
import type { Song } from "../types"
import { useEditNotice } from "./blockActions"
import { canClip, fitBars, runClipAction } from "./clipActions"
import { commonBars, parseBars, parseTempo } from "./ClipInspector"
import { onlyStretched, prepareStretched } from "./ClipTempoStatus"
import { select } from "./selection"
import { useStudio } from "./store"
import { TimelineController } from "./timeline/controller"
import { ROW_PITCH } from "./timeline/layout"
import { buildScene } from "./timeline/scene"

const clip = (id: string, t_start: number, src_end = 4, src_start = 0) => ({ id, source_rel: "a.wav", t_start, src_start, src_end, gain_db: 0, fade_in: 0, fade_out: 0 })
const spur = (id: string, ...clips: object[]) => ({ id, kind: "audio", name: id, color: null, mute: false, solo: false, clips, sends: {}, automation: [] })
/** 120 BPM: Ein Takt sind 2 Sekunden. k1 liegt von 2 bis 6 s, k2 von 10 bis 14 s auf der zweiten Spur. */
const lied = () => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], master: {}, score: {}, patterns: {},
  tracks: [spur("a", clip("k1", 2)), spur("b", clip("k2", 10))],
}) as unknown as Song
const s = () => useStudio.getState()
const c = (id: string) => chosenClips(s().song!, [id])[0]
const schritte = () => s().past.map((x) => x.label)
const dehnen = { ctrl: false, shift: true, alt: true }
let z: TimelineController
/** 0,1 Pixel je Tick: Eine Sekunde ist 96 Pixel breit. */
const ziehen = (von: number, nach: number, taste = dehnen, zeile = 0) => {
  const y = zeile * ROW_PITCH + 40
  z.blocks.down(von, y, taste); z.blocks.move((von + nach) / 2, y, taste); z.blocks.move(nach, y, taste)
}

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  z = new TimelineController(); z.view = { scale: 0.1, scroll: 0, width: 2000 }; z.scene = buildScene(s().song!); z.setSnap("beat" as never)
  z.durationOf = () => 4; select([])
})

describe("Inspektor", () => {
  it("versteht Prozent mit Komma, nur von 50 bis 200", () => {
    expect(["50", "87,5", "100", "200.0"].map(parseTempo)).toEqual([0.5, 0.875, 1, 2])
    expect(["49,9", "201", "", "schnell", "-100"].map(parseTempo)).toEqual([null, null, null, null, null])
    expect(["1", "16", "0", "1,5", "-2", "1000"].map(parseBars)).toEqual([1, 16, null, null, null, null])
  })
  it("schlägt die Taktzahl vor, bei verschiedenen keine", () => {
    expect(commonBars(s().song!, ["k1", "k2"])).toBe(2)
    const x = lied(); (x.tracks[1] as unknown as { clips: object[] }).clips = [clip("k2", 10, 8)]
    expect([commonBars(x, ["k2"]), commonBars(x, ["k1", "k2"])]).toEqual([4, null])
  })
  it("Schritte behalten den Abstand verschiedener Tempi und halten an der Grenze", () => {
    const x = setClipTempo(s().song!, ["k2"], 1.95), t = (y: Song) => chosenClips(y, ["k1", "k2"]).map(tempoOf)
    expect(t(stepClipTempo(x, ["k1", "k2"], 0.01))).toEqual([1.01, 1.96]); expect(t(stepClipTempo(x, ["k1", "k2"], 0.1))).toEqual([1.05, 2]); expect(t(stepClipTempo(stepClipTempo(x, ["k1", "k2"], 0.1), ["k1", "k2"], -0.05))).toEqual([1, 1.95])
    expect(stepClipTempo(setClipTempo(x, ["k1", "k2"], 2), ["k1", "k2"], 0.1)).toEqual(setClipTempo(x, ["k1", "k2"], 2))
  })
})

describe("An Takte anpassen und zurück", () => {
  it("ein Schritt im Verlauf, „Ursprüngliches Tempo“ geht nur mit eigenem Tempo", () => {
    select(["k1"]); expect([canClip(s().song!, "fit_bars", 0), canClip(s().song!, "tempo_reset", 0)]).toEqual([false, false])
    fitBars(["k1"], 3); expect(clipEnd(c("k1"))).toBeCloseTo(8); expect(tempoOf(c("k1"))).toBeCloseTo(4 / 6); expect(schritte()).toEqual(["clip_tempo"])
    expect([canClip(s().song!, "fit_bars", 0), canClip(s().song!, "tempo_reset", 0)]).toEqual([true, true])
    runClipAction("fit_bars", 0); expect(c("k1")).toEqual(clip("k1", 2))
    s().undo(); runClipAction("tempo_reset", 0); expect(c("k1")).toEqual(clip("k1", 2)); expect(schritte()).toEqual(["clip_tempo", "clip_tempo"])
  })
  it("reicht das Tempo nicht, bleibt der Clip und es steht da", () => {
    const vorher = s().song
    fitBars(["k1"], 9); expect(s().song).toBe(vorher); expect([useEditNotice.getState().hint, schritte()]).toEqual(["clip_bars", []])
    fitBars(["k1"], 1); expect(useEditNotice.getState().hint).toBeNull(); expect(tempoOf(c("k1"))).toBe(2)
  })
})

describe("Rechten Rand mit Umschalt+Alt ziehen", () => {
  it("dehnt mit Raster in einem Schritt, der Ausschnitt der Datei bleibt", () => {
    ziehen(574, 762); expect(z.blocks.preview).not.toBeNull(); z.blocks.up()
    expect(clipEnd(c("k1"))).toBeCloseTo(8); expect(c("k1")).toMatchObject({ t_start: 2, src_start: 0, src_end: 4 }); expect(schritte()).toEqual(["clip_tempo"])
    s().undo(); expect(c("k1")).toEqual(clip("k1", 2))
  })
  it("hält bei 50 und 200 %, Abbruch ändert nichts", () => {
    ziehen(574, 1900); z.blocks.up(); expect(tempoOf(c("k1"))).toBe(0.5); s().undo(); z.scene = buildScene(s().song!)
    ziehen(574, 10); z.blocks.up(); expect(tempoOf(c("k1"))).toBe(2); s().undo(); z.scene = buildScene(s().song!)
    const vorher = s().song; ziehen(574, 762); expect(z.blocks.cancel()).toBe(true); expect(s().song).toBe(vorher)
  })
  it("mehrere Clips bekommen dasselbe Tempo, nahtlose Teile bleiben nahtlos", () => {
    select(["k1", "k2"]); ziehen(574, 762); z.blocks.up(); expect([tempoOf(c("k1")), tempoOf(c("k2"))].map((x) => x.toFixed(4))).toEqual(["0.6667", "0.6667"])
    s().undo(); select(["k1"]); runClipAction("split", 4 * 960); const [a, b] = (s().song!.tracks[0] as unknown as { clips: { id: string }[] }).clips.map((x) => x.id)
    z.scene = buildScene(s().song!); select([a, b]); ziehen(574, 762); z.blocks.up(); expect(clipEnd(c(b))).toBeCloseTo(8); expect(c(b).t_start).toBeCloseTo(clipEnd(c(a)))
  })
  it("bleibt beim Dehnen, wenn die Tasten vor der Maus losgehen, der nächste Zug beginnt neu", () => {
    ziehen(574, 670); z.blocks.hold({ ctrl: false, shift: false, alt: false }); z.blocks.up(); expect(c("k1").tempo).toBeLessThan(1); expect(c("k1").src_end).toBe(4); expect(schritte().at(-1)).toBe("clip_tempo")
    z.scene = buildScene(s().song!); const tempo = c("k1").tempo, ende = 96 * clipEnd(c("k1")); ziehen(ende - 2, ende - 98, { ctrl: false, shift: false, alt: true }); z.blocks.up()
    expect(c("k1").tempo).toBe(tempo); expect(c("k1").src_end).toBeLessThan(4)
  })
  it("Alt allein kürzt wie bisher, ohne Raster", () => {
    ziehen(574, 500, { ctrl: false, shift: false, alt: true }); z.blocks.up(); expect(tempoOf(c("k1"))).toBe(1); expect(clipEnd(c("k1"))).toBeCloseTo(6 - 74 / 96, 2); expect(schritte()).toEqual(["clip_trim"])
  })
})

describe("Hinweis beim Rechnen", () => {
  const vorrat = (antwort: Promise<unknown>, da = true) => ({ settled: () => false, prune: vi.fn(), load: () => antwort, get: () => (da ? {} : undefined) }) as unknown as SampleStore
  it("kommt erst nach kurzer Zeit und verschwindet von selbst, ein Fehler wird gemeldet", async () => {
    expect(onlyStretched(s().song!)).toBeNull()
    const x = setClipTempo(s().song!, ["k1"], 0.8), busy = vi.fn(), failed = vi.fn()
    expect(onlyStretched(x)!.tracks.map((t) => t.id)).toEqual(["a"])
    let fertig = (_: unknown) => undefined as void
    prepareStretched(vorrat(new Promise((done) => { fertig = done })), x, busy, failed)
    expect(busy).not.toHaveBeenCalled(); vi.advanceTimersByTime(300); expect(busy.mock.calls).toEqual([[true]])
    fertig("kaputt"); await vi.advanceTimersByTimeAsync(0); expect(busy.mock.calls).toEqual([[true], [false]]); expect(failed).toHaveBeenCalledWith("kaputt")
  })
  it("schweigt, wenn nur die Datei fehlt oder schon ein neuer Stand gilt", async () => {
    const x = setClipTempo(s().song!, ["k1"], 0.8), busy = vi.fn(), failed = vi.fn()
    prepareStretched(vorrat(Promise.resolve("weg"), false), x, busy, failed)
    prepareStretched(vorrat(Promise.resolve("alt")), x, busy, failed)()
    await vi.advanceTimersByTimeAsync(500); expect([busy.mock.calls, failed.mock.calls]).toEqual([[[false]], []])
  })
})
