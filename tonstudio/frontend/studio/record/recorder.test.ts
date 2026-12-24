// Aufnahme mit echtem Transport und Ablaufplaner, nur Motor, Uhr und Zeitgeber sind nachgebildet.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ ticks: new Set<() => void>(), ctx: { currentTime: 0, state: "running" }, notes: [] as [string, number, number, boolean][], events: [] as unknown[], gate: null as Promise<void> | null }))
const api = vi.hoisted(() => ({ saveSong: vi.fn(), getSong: vi.fn(), importSong: vi.fn() }))
vi.mock("../../api", () => ({ tonstudioApi: api }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
vi.mock("../../engine/ticker", () => ({
  workerTicker: () => {
    let mine: (() => void) | null = null
    const stop = () => { if (mine) h.ticks.delete(mine); mine = null }
    return { start: (t: () => void) => { stop(); mine = t; h.ticks.add(t) }, stop, dispose: stop }
  },
}))
vi.mock("../../engine/click", () => ({
  Click: class { map = []; settings = { on: false, gainDb: 0, countInBars: 0 }; set(s: never) { this.settings = s } plan() {} stop() {} begin() {} countIn() {} dispose() {} },
}))
vi.mock("../../engine/engine", () => ({
  createEngine: async () => {
    await h.gate
    return {
      setTracks: async () => false, resetTrack() {}, tempo() {}, panic() {}, level: () => 0, input: () => ({}), dispose: async () => undefined,
      event: (id: string, e: unknown, time: number) => h.events.push([id, e, time]),
      noteOn: (id: string, pitch: number, _v: number, time: number) => h.notes.push([id, pitch, time, true]),
      noteOff: (id: string, pitch: number, time: number) => h.notes.push([id, pitch, time, false]),
    }
  },
}))

import type { Loop } from "../../engine/timeline"
import type { MidiTrack, Note, Pattern, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { switchTo, useLive } from "../live"
import { close, heardAt, play, position, seek, setClick, setLoop, stop, usePlayer } from "../player"
import { useStudio } from "../store"
import { playIn, playedOn } from "./playIn"
import { inputTrack } from "./inputTrack"
import { captureLast, MAX_PLAYED, startRecording, stopRecording } from "./recorder"
import { setRecordOptions, useRecorder } from "./recorderState"

const BAR = 1920
const muster = (...notes: Note[]): Pattern => ({ name: "", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, events: [], notes })
const spur = (id: string, more: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", name: id, gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, parts: [], ...more }) as unknown as MidiTrack
const lied = (t: Partial<MidiTrack> = {}, id = "s1") => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster([0, 240, 30, 100]) },
  tracks: [spur("t", t), spur("x", { parts: [{ id: "b", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false }] })] }) as unknown as Song
const st = () => useStudio.getState()
const r = () => useRecorder.getState()
const track = () => st().song!.tracks[0] as MidiTrack
const noten = () => track().parts.map((p) => st().song!.patterns[p.pattern_id].notes.map((n) => [n[0] + p.tick_start, n[1], n[2]]).sort((a, b) => a[0] - b[0] || a[2] - b[2]))
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
/** Lässt die Uhr laufen, wie im Browser mit Pausen für alles Aufgeschobene */
async function lauf(s: number) {
  const bis = h.ctx.currentTime + s
  while (h.ctx.currentTime < bis - 1e-9) {
    h.ctx.currentTime = Math.min(bis, h.ctx.currentTime + 0.025)
    for (const t of [...h.ticks]) t()
    await flush()
  }
}
let start = 0
/** Bis `s` Sekunden nach dem Songanfang */
const bis = (s: number) => lauf(start + s - h.ctx.currentTime)
const an = (pitch: number, id = "t") => playIn(id, { type: "on", pitch, velocity: 90, time: heardAt() })
const aus = (pitch: number, id = "t") => playIn(id, { type: "off", pitch, time: heardAt() })
/** Wann der Ton angeschlagen wurde, in Sekunden ab Songanfang */
const toene = (pitch: number, id = "t") => h.notes.filter((n) => n[0] === id && n[1] === pitch && n[3]).map((n) => Math.round((n[2] - start) * 1000) / 1000)
async function auf(song = lied(), loop: Loop | null = null) {
  await st().adopt("p1", song)
  setLoop(loop)
}
async function los(song = lied(), loop: Loop | null = null) {
  await auf(song, loop)
  await startRecording("t")
  start = h.ctx.currentTime + 0.1
}

beforeEach(async () => {
  vi.clearAllMocks()
  api.saveSong.mockImplementation(async (_p: string, s: Song) => ({ ...s, version: s.version + 1 }))
  api.importSong.mockImplementation(async (_p: string, s: Song) => ({ ...s, id: "kopie" }))
  vi.stubGlobal("AudioContext", class { baseLatency = 0; destination = {}; get currentTime() { return h.ctx.currentTime } get state() { return h.ctx.state } async resume() {} async close() {} })
  stopRecording(); stop()
  useStudio.setState({ status: "saved" })
  await st().close()
  close()
  useStudio.setState({ song: null, status: "saved", past: [], future: [] })
  h.ticks.clear(); h.notes.length = 0; h.events.length = 0; h.ctx.currentTime = 0; h.gate = null
  setClick({ on: false, gainDb: 0, countInBars: 0 })
  setRecordOptions({ mode: "overdub", range: undefined, quantize: undefined, delayMs: 0 })
  useEditNotice.setState({ error: null, hint: null })
  start = 0
})

describe("Aufnehmen", () => {
  it("Gespieltes klingt sofort, steht nach dem Stopp an seiner Stelle und ist ein Schritt; die Wiedergabe läuft weiter", async () => {
    await los()
    await bis(0.5); an(60)
    expect(toene(60)).toEqual([0.5])
    await bis(1); aus(60); an(64); await bis(1.25); aus(64)
    expect(st().past).toEqual([])
    stopRecording()
    expect([noten(), st().past.map((x) => x.label), r().state, usePlayer.getState().state]).toEqual([[[[480, 480, 60], [960, 240, 64]]], ["record"], "off", "playing"])
    st().undo()
    expect(track().parts).toEqual([])
  })
  it("über das Songende hinaus läuft es weiter, auch in einem leeren Song", async () => {
    const leer = { ...lied(), tracks: [spur("t")] } as Song
    await los(leer)
    await bis(5); an(60); await bis(5.5); aus(60)
    expect(r().state).toBe("recording")
    stop()
    expect([noten(), r().state]).toEqual([[[[4800, 480, 60]]], "off"])
  })
  it("Vorzähler: erst warten, dann aufnehmen; ein etwas zu früher Ton liegt auf der Eins", async () => {
    setClick({ on: true, gainDb: 0, countInBars: 1 })
    await auf(); await startRecording("t")
    start = h.ctx.currentTime + 2.1
    expect(r().state).toBe("waiting")
    await bis(-1); an(50); await bis(-0.8); aus(50)
    await bis(-0.05); an(60); await bis(0.5)
    expect(r().state).toBe("recording")
    aus(60); stopRecording()
    expect(noten()).toEqual([[[0, 480, 60]]])
  })
  it("im Lauf begonnen: zählt ab da, ohne die Wiedergabe zu stören", async () => {
    await auf(); await play(); start = h.ctx.currentTime + 0.1
    await bis(0.5); an(50); await bis(0.75); aus(50)
    await bis(1); void startRecording("t")
    expect(r().state).toBe("recording")
    await bis(1.5); an(60); await bis(1.75); stopRecording()
    expect(noten()).toEqual([[[1440, 240, 60]]])
  })
  it("Ausgleich und Versatz der Spur rücken das Gespielte nach vorn", async () => {
    setRecordOptions({ delayMs: 50 })
    await los(lied({ delay_ms: 100 }))
    await bis(1.15); an(60); await bis(1.65); aus(60); stopRecording()
    expect(noten()).toEqual([[[960, 480, 60]]])
    setRecordOptions({ delayMs: 9999 })
    expect(r().delayMs).toBe(500)
  })
  it("ohne Töne kein Schritt; eingefrorene Spur und unbekannte Spur nehmen nichts auf", async () => {
    await los(); await bis(1); stopRecording()
    expect(st().past).toEqual([])
    await startRecording("gibt es nicht")
    expect(r().state).toBe("off")
    useStudio.setState({ song: lied({ frozen: true }) })
    await startRecording("t")
    expect([r().state, useEditNotice.getState().hint]).toEqual(["off", "frozen"])
  })
  it("Stopp, während die Klänge noch laden, beendet auch die Aufnahme", async () => {
    let auf_ = () => {}
    h.gate = new Promise((ok) => { auf_ = ok })
    await auf()
    const wartet = startRecording("t")
    expect(r().state).toBe("waiting")
    stop(); auf_(); await wartet
    expect([r().state, usePlayer.getState().state, st().past]).toEqual(["off", "stopped", []])
  })
  it("anderer Song oder gelöschte Spur mitten in der Aufnahme: vorbei, ohne Fehler, Töne enden", async () => {
    await los(); await bis(0.5); an(60)
    st().change("track_delete", (s) => ({ ...s, tracks: s.tracks.slice(1) }))
    expect([r().state, h.notes.filter((n) => n[1] === 60).map((n) => n[3])]).toEqual(["off", [true, false]])
    useStudio.setState({ song: lied({}, "s2"), status: "saved" })
    await startRecording("t"); an(61)
    useStudio.setState({ song: lied({}, "s3") })
    expect([r().state, track().parts, playedOn("t"), usePlayer.getState().error]).toEqual(["off", [], [], null])
  })
})

describe("Nichts geht verloren", () => {
  const anderer = () => lied({}, "s2")
  const gespeichert = () => api.saveSong.mock.calls.map(([, s]) => [s.id, (s.tracks[0] as MidiTrack).parts.length])
  it.each([
    ["anderer Song", () => st().adopt("p1", anderer())],
    ["Song öffnen", () => st().open("p1", "s2")],
    ["Song schließen", () => st().close()],
    ["als neuen Song sichern", () => st().saveAsNew("Kopie")],
  ])("%s mitten in der Aufnahme: Sie landet vorher im alten Song und wird mit ihm gespeichert", async (name, weg) => {
    api.getSong.mockResolvedValue(anderer())
    await los(); await bis(0.5); an(60); await bis(1); aus(60)
    await weg()
    expect(r().state).toBe("off")
    if (name === "als neuen Song sichern") expect((api.importSong.mock.calls[0][1].tracks[0] as MidiTrack).parts).toHaveLength(1)
    else expect(gespeichert()).toEqual([["s1", 1]])
  })
  it("Aufnahme, die erst beginnt, während der alte Song noch gespeichert wird: Sie landet auch noch in ihm", async () => {
    let weiter = () => {}
    await los(); stopRecording()
    st().change("title", (s) => ({ ...s, title: "Neu" }))
    api.saveSong.mockImplementationOnce((_p: string, s: Song) => new Promise((ok) => { weiter = () => ok({ ...s, version: s.version + 1 }) }))
    const wechsel = st().adopt("p1", anderer())
    await flush()
    await startRecording("t"); await lauf(0.5); an(60); await lauf(0.5); aus(60)
    weiter(); await wechsel
    expect([st().song!.id, r().state, gespeichert()]).toEqual(["s2", "off", [["s1", 0], ["s1", 1]]])
  })
  it("passt die Aufnahme nicht in den Song, lässt sie sich danach ganz übernehmen, auch nach über einer Minute", async () => {
    await los(); await bis(0.5); an(60); await bis(1); aus(60)
    await bis(70); an(62); await bis(70.5); aus(62)
    const frei = st().song!.patterns
    useStudio.setState({ song: { ...st().song!, patterns: { p: muster(...Array.from({ length: 100_000 }, (): Note => [0, 1, 1, 1])) } } })
    stopRecording()
    expect([st().past, useEditNotice.getState().error === null]).toEqual([[], false])
    useStudio.setState({ song: { ...st().song!, patterns: frei } })
    captureLast("t")
    expect([noten().flat(), st().past.map((x) => x.label)]).toEqual([[[480, 480, 60], [67200, 480, 62]], ["record_last"]])
    captureLast("t")
    expect(useEditNotice.getState().hint).toBe("record_none")
  })
  it("ein Gerät im Dauerfeuer beendet die Aufnahme an der Obergrenze, mit Hinweis", async () => {
    await los(); await bis(0.5); an(60); await bis(1); aus(60)
    const time = heardAt()
    for (let i = 0; i < MAX_PLAYED + 10 && r().state !== "off"; i++) playIn("t", { type: "bend", value: 8192, time })
    expect([r().state, useEditNotice.getState().hint, noten()]).toEqual(["off", "record_full", [[[480, 480, 60]]]])
  }, 30_000)
  it("Stopp während des Ladens oder Vorzählens bricht auch den Start ab; eine laufende Wiedergabe bleibt", async () => {
    let auf_ = () => {}
    h.gate = new Promise((ok) => { auf_ = ok })
    await auf()
    const wartet = startRecording("t")
    stopRecording(); auf_(); await wartet
    expect([r().state, usePlayer.getState().state]).toEqual(["off", "stopped"])
    setClick({ on: true, gainDb: 0, countInBars: 1 })
    await startRecording("t"); await lauf(0.5)
    expect(usePlayer.getState().state).toBe("counting")
    stopRecording()
    expect([r().state, usePlayer.getState().state]).toEqual(["off", "stopped"])
    await play(); await lauf(0.5); void startRecording("t"); stopRecording()
    expect(usePlayer.getState().state).toBe("counting")
  })
  it("die Eingabe bleibt während der Aufnahme auf ihrer Spur, danach gilt wieder die Wahl", async () => {
    await los()
    expect(inputTrack(st().song!, r().trackId, "x")?.id).toBe("t")
    stopRecording()
    expect(inputTrack(st().song!, r().trackId, "x")?.id).toBe("x")
  })
  it("Live endet auf der Aufnahmespur und bleibt dort gesperrt: Die Runden sind zu hören", async () => {
    const song = lied()
    song.patterns.q = muster([0, 240, 70, 100])
    ;(song.tracks[0] as MidiTrack).slots = { A: "q" }
    await auf(song, { from: 0, to: BAR })
    switchTo("t", "A")
    await startRecording("t"); start = h.ctx.currentTime + 0.1
    await bis(0.5); an(60); await bis(0.75); aus(60)
    switchTo("t", "A")
    expect(useEditNotice.getState().hint).toBe("live_record")
    await bis(5)
    expect([toene(60), toene(70)]).toEqual([[0.5, 2.5, 4.5], []])
    stopRecording(); switchTo("t", "A")
    expect(useLive.getState().tracks.t?.next ?? useLive.getState().tracks.t?.now).toBe("A")
  })
})

describe("Loop", () => {
  const runde = { from: 0, to: BAR }
  it("Überlagern: Jede Runde klingt ab der nächsten mit, nie doppelt; der Song ändert sich erst beim Stopp, als ein Schritt", async () => {
    await los(lied(), runde)
    const vorher = st().song
    await bis(0.5); an(60); await bis(0.75); aus(60)
    await bis(1.9); an(62); await bis(1.95); aus(62)
    await bis(3); an(64); await bis(3.25); aus(64)
    await bis(5.5)
    expect(st().song).toBe(vorher)
    expect([toene(60), toene(62), toene(64)]).toEqual([[0.5, 2.5, 4.5], [1.9, 3.9], [3, 5]])
    stopRecording()
    expect([noten(), st().past.map((x) => x.label)]).toEqual([[[[480, 240, 60], [960, 240, 64], [1824, 48, 62]]], ["record"]])
    h.notes.length = 0
    await bis(7.7)
    expect([toene(60), toene(62), toene(64)]).toEqual([[6.5], [5.9], [7]])
  })
  it("Eins kurz vor dem Sprung: gehört zur nächsten Runde und klingt erst in der übernächsten wieder", async () => {
    await los(lied(), runde)
    await bis(1.96); an(60); await bis(2.25); aus(60)
    await bis(4.5)
    expect(toene(60)).toEqual([1.96, 4])
    stopRecording()
    expect(noten()).toEqual([[[0, 240, 60]]])
  })
  it("ans Raster gerückt klingt nichts doppelt, auch kurz vor dem Umlegen", async () => {
    setRecordOptions({ quantize: { step: 480 } })
    await los(lied(), runde)
    await bis(1.55); an(60); await bis(1.58); aus(60)
    await bis(5.9)
    expect(toene(60)).toEqual([1.55, 3.5, 5.5])
  })
  it("ohne Loop von Hand zurückgesprungen: Das Gespielte klingt auch dann mit", async () => {
    await los()
    await bis(1); an(60); await bis(1.25); aus(60); await bis(1.5)
    seek(0)
    const neu = h.ctx.currentTime
    await bis(3.2)
    const [erster, zweiter] = toene(60).map((s) => s + start - neu)
    expect([erster < 0, zweiter > 1 && zweiter < 1.3, toene(60).length]).toEqual([true, true, 2])
    stopRecording()
    expect(noten()).toEqual([[[960, 240, 60]]])
  })
  it("Ersetzen: Die alten Noten schweigen ab der nächsten Runde", async () => {
    setRecordOptions({ mode: "replace" })
    await los(lied({ parts: [{ id: "a", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false }] }), runde)
    await bis(1); an(60); await bis(1.25); aus(60)
    await bis(3.8)
    expect([toene(30), toene(60), toene(30, "x")]).toEqual([[0], [1, 3], [0, 2]])
  })
  it("Fassungen: je bespielter Runde ein Platz, während der Aufnahme klingt keine mit", async () => {
    setRecordOptions({ mode: "takes" })
    await los(lied(), runde)
    await bis(1); an(60); await bis(1.25); aus(60)
    await bis(5); an(62); await bis(5.25); aus(62)
    await bis(6.1); stopRecording()
    expect([toene(60), noten(), r().takes, Object.keys(track().slots!)]).toEqual([[1], [[[960, 240, 62]]], { slots: ["A", "B"], dropped: 0 }, ["A", "B"]])
  })
  it("neben Live-Umschalten auf einer anderen Spur", async () => {
    const song = lied()
    song.patterns.q = muster([0, 240, 70, 100])
    ;(song.tracks[1] as MidiTrack).slots = { A: "q" }
    await los(song, runde)
    await bis(0.5); an(60); await bis(0.75); aus(60)
    switchTo("x", "A")
    await bis(5)
    expect([toene(60), toene(70, "x"), toene(30, "x")]).toEqual([[0.5, 2.5, 4.5], [2, 4], [0]])
  })
})

describe("Nachträglich übernehmen", () => {
  it("im Lauf gespielt: an derselben Stelle, danach ist der Speicher leer", async () => {
    await auf(); await play(); start = h.ctx.currentTime + 0.1
    await bis(1); an(60); await bis(1.5); aus(60); await bis(1.8)
    captureLast("t")
    expect([noten(), st().past.map((x) => x.label)]).toEqual([[[[960, 480, 60]]], ["record_last"]])
    captureLast("t")
    expect([st().past.length, useEditNotice.getState().hint]).toEqual([1, "record_none"])
  })
  it("im Stillstand gespielt: der erste Ton kommt an den Abspielstrich", async () => {
    await auf(); await play(); stop(); seek(960)
    await lauf(1); an(60); await lauf(0.25); aus(60); await lauf(0.25); an(62); await lauf(0.25); aus(62)
    captureLast("t")
    expect([noten(), position()]).toEqual([[[[960, 240, 60], [1440, 240, 62]]], 960])
  })
  it("passt es nicht in den Song, bleibt das Gespielte erhalten", async () => {
    await auf(); await play(); start = h.ctx.currentTime + 0.1
    await bis(1); an(60); await bis(1.5); aus(60)
    const voll = muster(...Array.from({ length: 100_000 }, (): Note => [0, 1, 1, 1]))
    useStudio.setState({ song: { ...st().song!, patterns: { p: voll } } })
    captureLast("t")
    expect([st().past, useEditNotice.getState().error === null, playedOn("t").length]).toEqual([[], false, 2])
  })
})

describe("Direkter Ton", () => {
  it("mit Transponieren; Loslassen, zweiter Anschlag und Loslassen vor dem Laden", async () => {
    let auf_ = () => {}
    h.gate = new Promise((ok) => { auf_ = ok })
    await auf(lied({ transpose: 12 }))
    an(60); an(62); aus(62)
    auf_(); await flush()
    expect(h.notes.map((n) => [n[1], n[3]])).toEqual([[72, true]])
    an(60); aus(60)
    expect(h.notes.map((n) => [n[1], n[3]])).toEqual([[72, true], [72, false], [72, true], [72, false]])
    playIn("t", { type: "cc", controller: 64, value: 127, time: heardAt() })
    expect(h.events.at(-1)).toEqual(["t", [0, "cc", 64, 127], h.ctx.currentTime])
  })
})
