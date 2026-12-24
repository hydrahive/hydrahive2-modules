// Eigene Samples im Beatcomputer ohne Browser: Zeilen, Befehle, Hochladen, Ausschnitt, Wellenform, Hinweis beim Einfügen
import { beforeEach, describe, expect, it, vi } from "vitest"

const server = vi.hoisted(() => ({ library: vi.fn(), upload: vi.fn() }))
vi.mock("../../api", () => ({ tonstudioApi: server, fetchAudio: vi.fn() }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { newPad } from "../../edit/pads"
import type { LibraryItem, MidiTrack, Pad, Song } from "../../types"
import { runAction, useEditNotice } from "../blockActions"
import { grab } from "../history"
import { buildRoll } from "../piano/roll"
import { select } from "../selection"
import { useSounds } from "../soundStore"
import { useStudio } from "../store"
import { rowsOf } from "./beatModel"
import { dropSample, putSample, setChoke, setPadGain, setPadPan, setTune, trimPad, wholeFile } from "./sampleActions"
import { closeUp, sameGroup, trimmed } from "./sampleModel"
import { findSample, MAX_SAMPLE_MB, useSamples } from "./sampleStore"
import { peaks } from "./waveData"

const BAR = 1920
const lied = (id: string, spuren = 1, o: Partial<MidiTrack> = {}) => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: spuren ? { p: { name: "B", kind: "drums", length: BAR, grid: { steps: 16, swing: 0 }, notes: [[0, 120, 36, 100]], events: [] } } : {},
  tracks: spuren ? [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, gain_db: 0, pan: 0, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" },
    parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false }], ...o }] : [],
}) as unknown as Song
const datei = (source_rel: string, o: Partial<LibraryItem> = {}) => ({ source_rel, group: "media", name: source_rel, duration: 1, ...o }) as LibraryItem
const s = () => useStudio.getState()
const spur = () => s().song!.tracks[0] as MidiTrack
const pad = (pitch = 56) => spur().pads?.[pitch]
const schritte = () => s().past.map((x) => x.label)
const oeffne = async (projekt: string, song: Song) => { useStudio.setState({ status: "saved" }); await s().adopt(projekt, song) }

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  useStudio.setState({ status: "saved", song: null })
  useSamples.setState({ projectId: "p1", items: [], error: null, busy: false, failed: null })
  await s().adopt("p1", lied("s1"))
})

describe("Befehle", () => {
  it("eine Zeile mit Sample bleibt sichtbar, auch wenn sie leer ist", () => {
    const zeilen = () => rowsOf(buildRoll(s().song!, spur(), spur().parts[0]), [])
    putSample("a", 56, "x.wav")
    expect([zeilen(), pad()]).toEqual([[36, 38, 42, 46, 56], newPad("x.wav")])
    dropSample("a", 56)
    expect([zeilen(), schritte()]).toEqual([[36, 38, 42, 46], ["sample_set", "sample_clear"]])
  })
  it("beim Tauschen bleibt, was zum Kit gehört; dieselbe Datei noch einmal ändert nichts", () => {
    putSample("a", 56, "x.wav")
    setPadGain("a", 56, -6); setPadPan("a", 56, 0.5); setChoke("a", 56, 3); setTune("a", 56, 5); trimPad("a", 56, "start", 0.2, 1)
    const vorher = s().song
    putSample("a", 56, "x.wav")
    expect(s().song).toBe(vorher)
    putSample("a", 56, "y.wav")
    expect(pad()).toEqual({ ...newPad("y.wav"), gain_db: -6, pan: 0.5, choke: 3 })
  })
  it("ein Zug ist ein Schritt, der nächste ein neuer", () => {
    putSample("a", 56, "x.wav")
    grab(-1); for (const x of [0.1, 0.2, 0.3]) trimPad("a", 56, "start", x, 1)
    grab(-1); for (const x of [0.9, 0.8]) trimPad("a", 56, "end", x, 1)
    expect([pad()!.start_s, pad()!.end_s, schritte()]).toEqual([0.3, 0.8, ["sample_set", "sample_trim", "sample_trim"]])
    wholeFile("a", 56)
    expect([pad(), schritte().length]).toEqual([newPad("x.wav"), 4])
    s().undo(); s().undo()
    expect([pad()!.start_s, pad()!.end_s]).toEqual([0.3, null])
  })
  it("eingefrorene Spur: nichts ändert sich, der vorhandene Hinweis kommt", async () => {
    await oeffne("p1", lied("s2", 1, { frozen: true }))
    putSample("a", 56, "x.wav")
    expect([pad(), useEditNotice.getState().hint, useEditNotice.getState().trackId]).toEqual([undefined, "frozen", "a"])
  })
})

describe("Ausschnitt", () => {
  const p = (o: Partial<Pad>): Pad => ({ ...newPad("x"), ...o })
  it("bleibt in der Datei, Anfang vor Ende, am Schluss steht null", () => {
    expect(trimmed(p({}), 2, "start", -1)).toEqual({ start_s: 0 })
    expect(trimmed(p({}), 2, "start", 9)).toEqual({ start_s: 1.99 })
    expect(trimmed(p({ end_s: 1 }), 2, "start", 1.5)).toEqual({ start_s: 0.99 })
    expect(trimmed(p({ start_s: 1 }), 2, "end", 0)).toEqual({ end_s: 1.01 })
    expect([trimmed(p({}), 2, "end", 2), trimmed(p({}), null, "end", 7), trimmed(p({}), null, "start", 7)]).toEqual([{ end_s: null }, { end_s: 7 }, { start_s: 7 }])
  })
  it("Vergrößern lässt etwas Rand und bleibt in der Datei", () => {
    const { from, to } = closeUp(p({ start_s: 1, end_s: 2 }), 10)
    expect([from, to].map((x) => Math.round(x * 100) / 100)).toEqual([0.85, 2.15])
    expect(closeUp(p({}), 1)).toEqual({ from: 0, to: 1 })
  })
  it("Gruppe nennt die anderen Zeilen, „keine“ ist keine Gruppe", () => {
    const pads = { 42: p({ choke: 1 }), 46: p({ choke: 1 }), 36: p({}), 38: p({}) }
    expect([sameGroup(pads, 42), sameGroup(pads, 36), sameGroup(undefined, 36)]).toEqual([[46], [], []])
  })
  it("Spitzen je Spalte, auch bei mehr Spalten als Werten", () => {
    const wave = { duration: 1, samples: Float32Array.from([0, 0.5, -1, 0.25]) }
    expect([peaks(wave, 0, 1, 2), peaks(wave, 0.5, 1, 2)]).toEqual([[0.5, 1], [1, 0.25]])
    expect(peaks(wave, 0, 1, 8).every((x) => x >= 0 && x <= 1)).toBe(true)
  })
})

describe("Bibliothek", () => {
  const file = (size = 5) => ({ name: "k.wav", size }) as File
  it("Hochgeladenes liegt auf der Zeile, die beim Start gewählt war, und steht oben in der Liste", async () => {
    useSamples.setState({ items: [datei("alt.wav")] })
    server.upload.mockResolvedValue({ source_rel: "neu.wav", name: "k.wav" })
    await useSamples.getState().upload(file(), (i) => putSample("a", 38, i.source_rel))
    expect([pad(38), useSamples.getState().items!.map((i) => [i.source_rel, i.group])]).toEqual([newPad("neu.wav"), [["neu.wav", "tonstudio"], ["alt.wav", "media"]]])
  })
  it("abgelehnt oder zu groß: Meldung mit Namen, der Song bleibt", async () => {
    server.upload.mockRejectedValue(new Error("kein Audio"))
    await useSamples.getState().upload(file(), (i) => putSample("a", 38, i.source_rel))
    expect([useSamples.getState().failed, useSamples.getState().busy]).toEqual([{ name: "k.wav", error: new Error("kein Audio") }, false])
    await useSamples.getState().upload(file(MAX_SAMPLE_MB * 1024 * 1024 + 1), (i) => putSample("a", 38, i.source_rel))
    expect([useSamples.getState().failed, server.upload.mock.calls.length, spur().pads]).toEqual([{ name: "k.wav", error: null }, 1, undefined])
  })
  it("inzwischen ein anderer Song: Die Datei landet nicht auf dessen Spur", async () => {
    let fertig = (_: unknown) => {}
    server.upload.mockReturnValue(new Promise((ok) => { fertig = ok }))
    const lauf = useSamples.getState().upload(file(), (i) => putSample("a", 38, i.source_rel))
    await oeffne("p1", lied("s2"))
    fertig({ source_rel: "neu.wav", name: "k.wav" })
    await lauf
    expect([spur().pads, useSamples.getState().items!.length]).toEqual([undefined, 1])
  })
  it("Fehler beim Laden steht da, Kopien derselben Datei zählen als gefunden", async () => {
    server.library.mockRejectedValueOnce(new Error("weg"))
    await useSamples.getState().load("p1")
    expect(useSamples.getState().error).toEqual(new Error("weg"))
    server.library.mockResolvedValue([datei("a.wav", { copies: ["b.wav"] })])
    await useSamples.getState().load("p1")
    const { items, error } = useSamples.getState()
    expect([error, findSample(items, "b.wav")?.source_rel, findSample(items, "c.wav"), findSample(null, "a.wav")]).toEqual([null, "a.wav", undefined, undefined])
  })
})

it("Einfügen: Nur in einem anderen Projekt fallen Samples weg, dann steht es da", async () => {
  useSounds.setState({ projectId: "", banks: null })
  putSample("a", 36, "x.wav")
  const mitSample = s().song!
  const hinweis = () => useEditNotice.getState().hint
  select(["b1"]); runAction("copy", 0)
  await oeffne("p1", lied("s2", 0)); runAction("paste", 0)
  expect([pad(36), hinweis()]).toEqual([newPad("x.wav"), null])
  await oeffne("p2", lied("s3", 0)); runAction("paste", 0)
  expect([spur().pads, hinweis()]).toEqual([undefined, "paste_pads"])
  await oeffne("p2", lied("s4")); runAction("paste", 0)
  expect([s().song!.tracks.length, hinweis()]).toEqual([1, null])
  const eigen = { ...spur().instrument, soundfont: "eigen" }
  await oeffne("p1", { ...mitSample, tracks: [{ ...(mitSample.tracks[0] as MidiTrack), instrument: eigen }] })
  select(["b1"]); runAction("copy", 0)
  await oeffne("p2", lied("s5", 0)); runAction("paste", 0)
  expect(hinweis()).toBe("paste_bank_pads")
})
