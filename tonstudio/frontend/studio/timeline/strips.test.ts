// Leisten für Akkorde, Tempo und Takt bedienen, ohne Browser: Das Werkzeug bekommt eine Zeitachse aus dem offenen Song.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { NO_CHORD } from "../../edit/arrange"
import type { Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { useStudio } from "../store"
import { changeTempo, deleteSpot, findChords, noChordAt, nudgeSpot, toggleRamp, writeSpot } from "../stripActions"
import { pointText, useStrips } from "../strips"
import { TimelineController } from "./controller"
import { tempoY } from "./drawStrips"
import { buildScene, sameScene } from "./scene"

const BAR = 1920
const words = { language: "de", noChord: "kein Akkord" }
const dreiklang = (tick: number, ...toene: number[]) => toene.map((p) => [tick, BAR, p, 90])
const lied = (id = "s1", clips = false) => ({
  id, title: "T", version: 1, bpm: 120, time_signature: "4/4", key: null, sections: [],
  tempo_map: [{ tick: 0, bpm: 120 }, { tick: 2 * BAR, bpm: 90 }], signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 2 * BAR, num: 3, den: 4 }],
  chords: [{ tick: BAR, name: "Am" }],
  patterns: { p: { name: "", kind: "notes", length: 2 * BAR, grid: { steps: 16, swing: 0 }, notes: [...dreiklang(0, 60, 64, 67), ...dreiklang(BAR, 53, 57, 60)], events: [] } },
  tracks: [
    { id: "a", kind: "midi", name: "A", role: "other", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
      instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
      parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: 2 * BAR, offset: 0, mute: false }] },
    ...(clips ? [{ id: "x", kind: "audio", mute: false, solo: false, clips: [{ id: "k", source_rel: "a.mp3", t_start: 1, src_start: 0, src_end: 2 }] }] : []),
  ],
}) as unknown as Song

const s = () => useStudio.getState()
const song = () => s().song!
const labels = () => s().past.map((x) => x.label)
const hinweis = () => useEditNotice.getState().hint
const wahl = () => useStrips.getState().selected
let z: TimelineController
const ziehen = (kind: "chords" | "tempo" | "signature", von: number, nach: number, alt = false) => {
  z.scene = buildScene(song())
  z.strips.down(kind, von)
  z.strips.move((von + nach) / 2, alt)
  z.strips.move(nach, alt)
}

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  z = new TimelineController()
  z.setSnap("beat")
  z.view = { scale: 0.1, scroll: 0, width: 1000 }
  z.scene = buildScene(song())
})

describe("Maus", () => {
  it("zieht mit Raster, erst beim Loslassen und als ein Schritt, mit Alt frei", () => {
    const vorher = song()
    ziehen("chords", 195, 300)
    expect([song() === vorher, z.strips.preview?.chords]).toEqual([true, [{ tick: 2880, name: "Am" }]])
    z.strips.up()
    expect([song().chords, labels(), wahl()]).toEqual([[{ tick: 2880, name: "Am" }], ["chord_move"], { kind: "chords", tick: 2880 }])
    ziehen("tempo", 386, 300, true); z.strips.up()
    expect(song().tempo_map).toEqual([{ tick: 0, bpm: 120 }, { tick: 2980, bpm: 90 }])
  })
  it("Taktwechsel landen auf dem Taktstrich, die ersten Einträge bleiben, Esc bricht ab", () => {
    ziehen("signature", 386, 230); z.strips.up()
    expect([song().signature_map[1].tick, wahl()?.tick]).toEqual([BAR, BAR])
    const danach = song()
    ziehen("tempo", 2, 300); z.strips.up()
    ziehen("signature", 2, 300); z.strips.up()
    ziehen("chords", 195, 300)
    expect(z.strips.active).toBe(true)
    z.strips.cancel(); z.strips.up()
    expect([song() === danach, z.strips.preview, z.strips.active]).toEqual([true, null, false])
  })
  it("trifft die Beschriftung, nicht die leere Fläche daneben", () => {
    expect([z.strips.hit("chords", 190), z.strips.hit("chords", 260), z.strips.hit("chords", 100)]).toEqual([{ kind: "chords", tick: BAR }, null, null])
  })
})

describe("Tippen, Tasten und Menü", () => {
  it("Akkord setzen, ändern, „kein Akkord“, löschen: je ein Schritt", () => {
    writeSpot({ kind: "chords", tick: 0 }, "hmoll7", words)
    writeSpot({ kind: "chords", tick: 0 }, "Bm7", words)          // steht schon so da
    writeSpot({ kind: "chords", tick: 0 }, "kein Akkord", words)
    expect(song().chords[0]).toEqual({ tick: 0, name: NO_CHORD })
    expect(pointText(song().chords[0], words)).toBe("kein Akkord")
    noChordAt(960)
    deleteSpot({ kind: "chords", tick: 960 })
    expect([labels(), wahl()]).toEqual([["chord_set", "chord_set", "chord_set", "chord_delete"], null])
  })
  it("Tempo mit Komma, Rampe an und aus, falsche Eingaben erklären sich", () => {
    writeSpot({ kind: "tempo", tick: BAR }, "92,5", words)
    expect(pointText(song().tempo_map[1], words)).toBe("92,5")
    toggleRamp(BAR)
    expect(song().tempo_map[1]).toEqual({ tick: BAR, bpm: 92.5, ramp: true })
    toggleRamp(BAR)
    expect(labels()).toEqual(["tempo_set", "tempo_ramp", "tempo_ramp"])
    const danach = song()
    for (const text of ["schnell", "0", "401"]) { writeSpot({ kind: "tempo", tick: 0 }, text, words); expect(hinweis()).toBe("tempo") }
    toggleRamp(2 * BAR)
    expect(hinweis()).toBe("ramp")
    deleteSpot({ kind: "tempo", tick: 0 })
    expect(song()).toBe(danach)
  })
  it("Takt: 6/8 geht, 4/5 nicht, derselbe Takt sagt Bescheid", () => {
    writeSpot({ kind: "signature", tick: 2000 }, "6 / 8", words)
    expect([song().signature_map[1], wahl()?.tick]).toEqual([{ tick: BAR, num: 6, den: 8 }, BAR])
    writeSpot({ kind: "signature", tick: 0 }, "4/5", words)
    expect(hinweis()).toBe("signature")
    writeSpot({ kind: "signature", tick: BAR + 1440 }, "6/8", words)
    expect([hinweis(), labels()]).toEqual(["signature_same", ["signature_set"]])
  })
  it("gehaltene Pfeiltasten sind ein Schritt und löschen unterwegs nichts", () => {
    writeSpot({ kind: "chords", tick: BAR + 480 }, "F", words)
    nudgeSpot({ kind: "chords", tick: BAR }, 1, (t) => t + 480, false)
    nudgeSpot(wahl()!, 1, (t) => t + 480, true)
    expect(song().chords).toEqual([{ tick: BAR + 480, name: "F" }, { tick: BAR + 1440, name: "Am" }])
    changeTempo(0, 1, false)
    changeTempo(0, 1, true)
    expect([song().bpm, labels()]).toEqual([122, ["chord_set", "chord_move", "tempo_set"]])
    nudgeSpot({ kind: "signature", tick: 2 * BAR }, -1, (t) => t, false)
    expect(song().signature_map[1].tick).toBe(BAR)
  })
  it("Audio-Clips: Der Hinweis kommt einmal je Song", async () => {
    useStudio.setState({ status: "saved" })
    await s().adopt("p1", lied("mit-clips", true))
    changeTempo(0, 5, false)
    expect(hinweis()).toBe("audio_tempo")
    changeTempo(0, 5, false)
    expect(hinweis()).toBeNull()
  })
})

describe("Akkorde erkennen", () => {
  it("lässt vorhandene stehen, ersetzt sie nur auf Wunsch, nur im Bereich", () => {
    findChords({ per: "bar" })
    expect(song().chords.slice(0, 2)).toEqual([{ tick: 0, name: "C" }, { tick: BAR, name: "Am" }])
    findChords({ per: "bar" })
    expect([hinweis(), labels()]).toEqual(["chords_same", ["chord_detect"]])
    findChords({ per: "bar", overwrite: true, from: BAR, to: 2 * BAR })
    expect(song().chords.slice(0, 2).map((c) => c.name)).toEqual(["C", "F"])
  })
  it("ohne Noten kommt ein Hinweis, der Song bleibt", () => {
    const vorher = song()
    findChords({ per: "half", from: 10 * BAR, to: 12 * BAR })
    expect([hinweis(), song() === vorher]).toEqual(["chords_none", true])
    s().change("x", (x) => ({ ...x, chords: [], patterns: { p: { ...x.patterns.p, notes: [[0, 240, 60, 90]] } } }))
    findChords({ per: "bar" })
    expect([hinweis(), labels()]).toEqual(["chords_unclear", ["x"]])
  })
})

it("Bild: Akkorde zeichnen neu, höheres Tempo liegt höher", () => {
  expect(sameScene(song(), { ...song(), chords: [] })).toBe(false)
  const { tempo_map } = song()
  expect(tempoY(tempo_map, 120)).toBeLessThan(tempoY(tempo_map, 90))
})
