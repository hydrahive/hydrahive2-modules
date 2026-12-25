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
import type { Note, Song } from "../../types"
import { close, play, position, seek, setLoop, soundingTick, stop, usePlayer } from "../player"
import "../record/recorder"
import { timeLog } from "../record/timeLog"
import { useStudio } from "../store"
import { listen, useListen } from "./listen"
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
  useProposals.setState({ songId: "s1", items: [vorschlag("kurz", "ab"), vorschlag("lang", "abcdabcd"), vorschlag("ohne", "abc")] })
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
