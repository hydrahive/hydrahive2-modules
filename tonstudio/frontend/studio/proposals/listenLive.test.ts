// Vorgeschlagenen Ablauf anhören mit echtem Player, Transport und Ablaufplaner. Nur Motor, Uhr und Zeitgeber sind nachgebildet.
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

vi.mock("./api", () => ({ proposalsApi: { list: vi.fn(), get: vi.fn(), report: vi.fn() } }))

import type { ArrangementProposal } from "../../edit/arrangement"
import type { Proposal } from "../../edit/proposals"
import type { MidiTrack, Note, Song } from "../../types"
import { recordPad, stopPadRecording, usePadRecorder } from "../launchRecord"
import { startPad, stopAllPads } from "../launchpad"
import { useLive } from "../live"
import { close, heardAt, play, position, seek, setLoop, soundingTick, stop, usePlayer } from "../player"
import { startRecording, stopRecording } from "../record/recorder"
import { playIn } from "../record/playIn"
import { useRecorder } from "../record/recorderState"
import { timeLog } from "../record/timeLog"
import { useStudio } from "../store"
import { listen, setAlone, useListen } from "./listen"
import { useProposals } from "./store"

const T = 1920
/** Vier Abschnitte zu je zwei Takten, ein Takt dauert zwei Sekunden */
const lied = () => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], score: { ref: null },
  sections: ["a", "b", "c", "d"].map((id, i) => ({ id, name: id, kind: "verse", tick_start: 2 * i * T, tick_end: 2 * (i + 1) * T, lyrics_section: null })),
  patterns: { p: { name: "", kind: "notes", length: 8 * T, grid: { steps: 16, swing: 0 }, events: [], notes: Array.from({ length: 8 }, (_, i): Note => [i * T, 240, 60 + i, 90]) } },
  tracks: [{ id: "t", kind: "midi", name: "t", gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, parts: [{ id: "b", pattern_id: "p", tick_start: 0, length: 8 * T, offset: 0, mute: false }] }],
}) as unknown as Song
const vorschlag = (id: string, order: string): ArrangementProposal => ({
  id, state: "open", kind: "arrangement", title: id, reason: "", song_version: 1, order: [...order], updated_at: "",
  origin: { agent_id: "", agent: "", session_id: "", user: "", created_at: "" }, sections: lied().sections.map(({ id, name, tick_start, tick_end }) => ({ id, name, tick_start, tick_end })),
})
/** Ein Takt Noten auf der Spur `t` */
const noten = (id: string, takt: number): Proposal => ({
  ...vorschlag(id, "a"), kind: "bass", target: { track_id: "t", new_track: null, transpose: 0, velocity_offset: 0 }, tick_start: (takt - 1) * T, length: T,
  pattern: { name: id, kind: "notes", length: T, grid: { steps: 16, swing: 0 }, events: [], notes: [[0, 240, 40, 90]] },
}) as unknown as Proposal
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
async function lauf(s: number) {
  const bis = h.ctx.currentTime + s
  while (h.ctx.currentTime < bis - 1e-9) {
    h.ctx.currentTime = Math.min(bis, h.ctx.currentTime + 0.025)
    vi.advanceTimersByTime(25)
    for (const t of [...h.ticks]) t()
    await flush()
  }
}
const takt = () => Math.floor(position() / T + 1e-6) + 1
const klang = () => Math.floor(soundingTick() / T + 1e-6) + 1
const stand = () => [usePlayer.getState().state, useListen.getState().id]
/** Läuft der Song schon, bevor jemand anhört */
async function laeuft(ab: number) { await play(); seek((ab - 1) * T); await lauf(0.5); expect([stand(), takt()]).toEqual([["playing", null], ab]) }

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal("AudioContext", class { get currentTime() { return h.ctx.currentTime } sampleRate = 48000; destination = {}; async resume() {} async close() {} })
  close(); useListen.setState({ id: null, alone: false }); h.ticks.clear(); h.ctx.currentTime = 10; h.notes.length = 0
  useStudio.setState({ song: null, past: [], future: [], status: "saved" }); useStudio.setState({ projectId: "p", song: lied() }); setLoop(null)
  useProposals.setState({ songId: "s1", items: [vorschlag("kurz", "ab"), vorschlag("lang", "abcdabcd"), vorschlag("ohne", "abc")], full: { vorn: noten("vorn", 1), hinten: noten("hinten", 12) } })
})

describe("Ablauf anhören, während der Song läuft", () => {
  it("kürzerer Ablauf: Die Wiedergabe hält nicht an, auch wenn die Stelle hinter seinem Ende liegt oder wegfällt", async () => {
    await laeuft(7); await listen("kurz"); await lauf(0.6)
    expect([stand(), klang()]).toEqual([["playing", "kurz"], 4])          // ein Takt vor der ersten Änderung
    await listen("kurz"); await lauf(0.5); expect(stand()).toEqual(["playing", null]); stop()
    seek(7.9 * T); await play(); await lauf(0.1); await listen("ohne", 0); await lauf(0.6); expect([stand(), takt()]).toEqual([["playing", "ohne"], 1])
  })
  it("längerer Ablauf: Anhalten jenseits des Songendes lässt den Song an derselben Musik weiterlaufen, danach endet er wie sonst", async () => {
    await laeuft(1); await listen("lang", 6); await lauf(0.5); expect([klang(), takt()]).toEqual([13, 5])
    await listen("lang"); await lauf(0.5); expect([stand(), takt(), klang()]).toEqual([["playing", null], 5, 5])
    await lauf(8); expect(stand()).toEqual(["stopped", null])
  })
  it("passt er nach einer Änderung nicht mehr, läuft der Song ebenso weiter", async () => {
    await laeuft(1); await listen("lang", 6); await lauf(0.5)
    useStudio.getState().change("section_rename", (s) => ({ ...s, sections: s.sections.map((x) => ({ ...x, name: "Neu" })) }))
    await lauf(0.5); expect([stand(), takt(), klang()]).toEqual([["playing", null], 5, 5])
  })
  it("ohne laufenden Song endet mit dem Ablauf auch die Wiedergabe", async () => {
    await listen("kurz"); await lauf(0.5); expect(stand()).toEqual(["playing", "kurz"]); await lauf(3); expect(stand()).toEqual(["stopped", null])
  })
  it("im Protokoll für nachträgliches Übernehmen fehlt die Zeit des Anhörens, danach stimmen die Stellen", async () => {
    await laeuft(1); const von = h.ctx.currentTime; await listen("lang", 6); await lauf(3); await listen("lang"); const bis = h.ctx.currentTime; await lauf(1)
    expect(timeLog().filter((s) => s.until > von + 0.05 && s.at < bis - 0.05)).toEqual([])
    const letzter = timeLog().at(-1)!; expect(letzter.at).toBeGreaterThanOrEqual(bis - 0.05)
    expect(letzter.clock.toTicks(letzter.second + h.ctx.currentTime - letzter.at)).toBeCloseTo(position(), 0)
  })
})

describe("Noten anhören, während der Song läuft", () => {
  it("allein, von weit hinten nach vorn und mit dem Haken mittendrin: Es hält nie an", async () => {
    setAlone(true); await laeuft(7); await listen("vorn"); await lauf(0.5); expect([stand(), takt()]).toEqual([["playing", "vorn"], 1]); setAlone(false)
    await listen("hinten"); await lauf(0.5); expect([stand(), takt()]).toEqual([["playing", "hinten"], 12])
    await listen("vorn"); await lauf(0.5); expect([stand(), takt()]).toEqual([["playing", "vorn"], 1])
    seek(5 * T); await lauf(0.5); setAlone(true); await lauf(0.5); expect([stand(), takt()]).toEqual([["playing", "vorn"], 1])
    setAlone(false); await lauf(0.3); expect([stand(), takt()]).toEqual([["playing", "vorn"], 1])
  })
})

describe("Aufnahme und Pads beenden das Anhören eines Ablaufs, ohne davon gestört zu werden", () => {
  const spur = () => useStudio.getState().song!.tracks[0] as MidiTrack
  const spielen = (pitch: number, type: "on" | "off") => playIn("t", type === "on" ? { type, pitch, velocity: 90, time: heardAt() } : { type, pitch, time: heardAt() })
  /** Ton in der Mitte des Takts, der an dieser Songstelle beginnt */
  async function tonIn(ziel: number) { while (position() < (ziel - 0.5) * T) await lauf(0.025); spielen(77, "on"); await lauf(0.25); spielen(77, "off") }
  it("Tasten: Die Aufnahme läuft, und der Ton steht an seiner Stelle im Song", async () => {
    await laeuft(1); await listen("lang", 6); await lauf(0.5); expect(takt()).toBe(5)
    void startRecording("t"); await lauf(0.3); expect([stand(), useRecorder.getState().state, takt()]).toEqual([["playing", null], "recording", 5])
    await tonIn(6); await lauf(0.2); stopRecording(); await flush()
    const { song } = useStudio.getState(); const neu = spur().parts.flatMap((p) => song!.patterns[p.pattern_id].notes.filter((n) => n[2] === 77).map((n) => (n[0] + p.tick_start) / T))
    expect(neu).toHaveLength(1); expect(neu[0]).toBeCloseTo(5.5, 1)
  })
  it("Pad: Die Aufnahme beginnt am nächsten Takt und behält, was gespielt wurde", async () => {
    await laeuft(1); await listen("lang", 6); await lauf(0.5)
    recordPad("t", "A"); await flush(); expect([stand(), usePadRecorder.getState().state]).toEqual([["playing", null], "waiting"])
    await lauf(0.2); expect(usePadRecorder.getState().state).toBe("waiting"); while (position() < 5.02 * T) await lauf(0.025); expect(usePadRecorder.getState().state).toBe("recording")
    await tonIn(6); stopPadRecording(); await lauf(2.2); expect(usePadRecorder.getState().state).toBe("off")
    const { song } = useStudio.getState(), platz = spur().slots?.A; expect(platz).toBeDefined()
    const [ton] = song!.patterns[platz!].notes; expect([ton[2], song!.patterns[platz!].length]).toEqual([77, T]); expect(ton[0] / T).toBeCloseTo(0.5, 1); stop()
  })
  it("Pad starten: Der Platz spielt ab dem nächsten Takt des Songs", async () => {
    useStudio.getState().change("slot", (s) => ({ ...s, patterns: { ...s.patterns, q: { ...s.patterns.p, length: T, notes: [[0, 240, 99, 90]] } }, tracks: s.tracks.map((t) => ({ ...t, slots: { B: "q" } }) as MidiTrack) }))
    await laeuft(1); await listen("lang", 6); await lauf(0.5); h.notes.length = 0; startPad("t", "B"); await lauf(0.4)
    expect([stand(), Object.keys(useLive.getState().tracks), h.notes.filter((n) => n[1] === 99)]).toEqual([["playing", null], ["t"], []])
    while (position() < 5.1 * T) await lauf(0.025)
    expect(h.notes.filter((n) => n[1] === 99 && n[3])).toHaveLength(1); stopAllPads(); stop()
  })
  /** Der Song hat 8 Takte, der angehörte Vorschlag steht in Takt 12. */
  async function dahinter() { await laeuft(1); await listen("hinten"); await lauf(0.5); expect([stand(), takt()]).toEqual([["playing", "hinten"], 12]) }
  it("hinter dem Songende: Tasten-Aufnahme, Pad-Aufnahme und Pad-Start laufen dort weiter", async () => {
    await dahinter(); void startRecording("t"); await lauf(0.5); expect([stand(), useRecorder.getState().state, takt()]).toEqual([["playing", null], "recording", 12]); stopRecording(); await flush(); stop()
    await dahinter(); recordPad("t", "A"); await lauf(2); expect([stand(), usePadRecorder.getState().state, takt()]).toEqual([["playing", null], "recording", 13]); stopPadRecording(); await lauf(2.2); stopAllPads(); stop(); await flush()
    useStudio.getState().change("slot", (s) => ({ ...s, patterns: { ...s.patterns, q: { ...s.patterns.p, length: T, notes: [[0, 240, 99, 90]] } }, tracks: s.tracks.map((t) => ({ ...t, slots: { B: "q" } }) as MidiTrack) }))
    await dahinter(); h.notes.length = 0; startPad("t", "B"); await lauf(2); expect([stand(), takt(), h.notes.filter((n) => n[1] === 99 && n[3]).length]).toEqual([["playing", null], 13, 1]); stopAllPads(); stop()
  })
  it("danach endet der Song wieder von selbst", async () => {
    await dahinter(); void startRecording("t"); await lauf(0.3); stopRecording(); await lauf(0.3); expect(usePlayer.getState().state).toBe("stopped")
    seek(7 * T); await play(); await lauf(2.5); expect(usePlayer.getState().state).toBe("stopped")
  })
})

describe("Mix anhören, während der Song läuft", () => {
  const mix = { ...vorschlag("mix", "a"), kind: "mix", changes: [{ kind: "track", id: "t", values: { gain_db: { before: 0, after: -6 } } }] } as never
  beforeEach(() => { const { items } = useProposals.getState(); useProposals.setState({ items: [mix, ...items!] }) })
  it("geht an derselben Stelle weiter, auch nach einem längeren Ablauf jenseits des Songendes", async () => {
    await laeuft(3); await listen("mix"); await lauf(0.3); expect([stand(), takt()]).toEqual([["playing", "mix"], 3])
    await listen("lang", 6); await lauf(0.5); expect([klang(), takt()]).toEqual([13, 5])
    await listen("mix"); await lauf(0.3); expect([stand(), takt(), klang()]).toEqual([["playing", "mix"], 5, 5])
    await listen("mix"); await lauf(0.3); expect([stand(), takt()]).toEqual([["playing", null], 5])
  })
  it("nach Noten hinter dem Songende geht es von vorn los, statt anzuhalten", async () => {
    await laeuft(3); await listen("hinten"); await lauf(0.5); expect(takt()).toBe(12)
    await listen("mix"); await lauf(0.5); expect([stand(), takt()]).toEqual([["playing", "mix"], 1])
  })
})
