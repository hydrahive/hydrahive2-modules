// Live-Umschalten mit echtem Transport und Ablaufplaner, nur Motor, Uhr und Zeitgeber sind nachgebildet.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ ticks: new Set<() => void>(), ctx: { currentTime: 0 }, notes: [] as [string, number, number, boolean][] }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
vi.mock("../engine/ticker", () => ({
  workerTicker: () => {
    let mine: (() => void) | null = null
    const stop = () => { if (mine) h.ticks.delete(mine); mine = null }
    return { start: (t: () => void) => { stop(); mine = t; h.ticks.add(t) }, stop, dispose: stop }
  },
}))
vi.mock("../engine/click", () => ({ Click: class { map = []; settings = { on: false, gainDb: 0, countInBars: 0 }; plan() {} set() {} stop() {} begin() {} countIn() {} dispose() {} } }))
vi.mock("../engine/engine", () => ({
  createEngine: async () => ({
    setTracks: async () => false, event() {}, resetTrack() {}, tempo() {}, panic() {}, level: () => 0, input: () => null, dispose: async () => undefined,
    noteOn: (id: string, pitch: number, _v: number, time: number) => h.notes.push([id, pitch, time, true]),
    noteOff: (id: string, pitch: number, time: number) => h.notes.push([id, pitch, time, false]),
  }),
}))

import type { Loop } from "../engine/timeline"
import type { MidiTrack, Note, Pattern, Song } from "../types"
import { switchTo, useLive } from "./live"
import { close, play, playedPosition, seek, setLoop, stop, usePlayer } from "./player"
import { useStudio } from "./store"

const BAR = 1920
const muster = (pitch: number): Pattern => ({ name: "", kind: "drums", length: BAR, grid: { steps: 16, swing: 0 }, events: [], notes: [0, 1, 2, 3].map((i): Note => [i * 480, 240, pitch + i, 100]) })
const spur = (id: string, more: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, slots: { A: "a", B: "b" },
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" },
  parts: [{ id: `p${id}`, pattern_id: "p", tick_start: 0, length: 8 * BAR, offset: 0, mute: false }], ...more }) as MidiTrack
const lied = (more: Partial<MidiTrack> = {}, id = "s1") => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster(30), a: muster(50), b: muster(60) }, tracks: [spur("t", more), spur("x")] }) as unknown as Song
const st = () => useStudio.getState()
const live = () => useLive.getState().tracks.t
const lauf = (s: number) => { const bis = h.ctx.currentTime + s; while (h.ctx.currentTime < bis - 1e-9) { h.ctx.currentTime += 0.025; for (const t of [...h.ticks]) t() } }
/** Angeschlagene Töne der Spur ab Uhrzeit `ab`, ein Viertel dauert 0,5 s, der Song beginnt bei `start` */
let start = 0
const toene = (id = "t") => h.notes.filter((n) => n[0] === id && n[3]).map((n) => `${Math.round((n[2] - start) * 2000) / 1000}:${n[1]}`)
async function los(song = lied(), loop: Loop | null = null) {
  await st().adopt("p1", song)
  setLoop(loop)
  await play()
  start = h.ctx.currentTime + 0.1
  lauf(0.1)
}
/** Nach dem Lauf: Jeder Ton hat sein Ende, und kein Ton beginnt, solange er noch klingt. */
function sauber() {
  const an = new Map<string, number>()
  for (const [id, pitch, , on] of [...h.notes].sort((a, b) => a[2] - b[2] || Number(a[3]) - Number(b[3]))) {
    const key = `${id}/${pitch}`
    an.set(key, (an.get(key) ?? 0) + (on ? 1 : -1))
    expect(an.get(key), key).toBeLessThanOrEqual(1)
    expect(an.get(key), key).toBeGreaterThanOrEqual(0)
  }
}
const folge = (von: number, ...erste: number[]) => erste.flatMap((e, t) => [0, 1, 2, 3].map((i) => `${von + t * 4 + i}:${e + i}`))

beforeEach(async () => {
  vi.stubGlobal("AudioContext", class { get currentTime() { return h.ctx.currentTime } destination = {}; async resume() {} async close() {} })
  stop()
  await st().close()
  useStudio.setState({ song: null, status: "saved", past: [], future: [] })
  close()
  h.ticks.clear(); h.notes.length = 0; h.ctx.currentTime = 0
})

describe("im Lauf", () => {
  it("übernimmt genau am Taktende, der Song und sein Verlauf bleiben unberührt, andere Spuren laufen weiter", async () => {
    await los()
    const { song } = st()
    lauf(0.7); switchTo("t", "A")
    expect(live()).toEqual({ now: null, next: "A" })
    lauf(2); expect(live()).toEqual({ now: "A", next: undefined })
    lauf(2.7)
    expect(toene().slice(0, 11)).toEqual(folge(0, 30, 50, 50).slice(0, 11))
    expect(toene("x").slice(0, 11)).toEqual(folge(0, 30, 30, 30).slice(0, 11))
    expect([st().song === song, st().past.length, st().status]).toEqual([true, 0, "saved"])
    switchTo("t", null); expect(live()).toEqual({ now: "A", next: null })
    lauf(3); expect(live()).toBeUndefined()
    expect(toene().slice(12, 16)).toEqual(folge(12, 30)); sauber()
  })
  it.each([["Taktende auf dem Loop-Ende", { from: 0, to: BAR }, 4], ["Loop über zwei Takte", { from: 0, to: 2 * BAR }, 8]])("%s: kein Ton doppelt, keiner fehlt", async (_, loop, viertel) => {
    await los(lied(), loop)
    lauf(viertel / 2 - 1.2); switchTo("t", "A"); lauf(0.4 + viertel)
    switchTo("t", "B"); lauf(3)
    const soll = viertel === 4 ? folge(0, 30, 50, 50, 60) : folge(0, 30, 30, 50, 50, 50, 50, 60)
    expect(toene().slice(0, soll.length)).toEqual(soll); sauber()
  })
  it.each([-400, 400])("Spur mit %i ms Zeitversatz schaltet im Loop ebenso sauber um", async (delay_ms) => {
    await los(lied({ delay_ms }), { from: 0, to: BAR })
    lauf(2.6); switchTo("t", "A"); lauf(4)
    const hoehen = toene().map((x) => Number(x.split(":")[1]))
    const wechsel = hoehen.findIndex((x) => x >= 50)
    expect(hoehen.slice(wechsel, wechsel + 4)).toEqual([50, 51, 52, 53])
    expect(hoehen[wechsel - 1]).toBe(33); sauber()
  })
  it("Noten im Platz geändert: wirkt sofort, Live bleibt", async () => {
    await los(); switchTo("t", "A"); lauf(2.6)
    st().change("x", (s) => ({ ...s, patterns: { ...s.patterns, a: muster(70) } })); lauf(1)
    expect([toene().slice(4, 8), live().now]).toEqual([["4:50", "5:51", "6:72", "7:73"], "A"]); sauber()
  })
  it("Springen: Live bleibt und gilt ab der neuen Stelle, auch was noch wartete", async () => {
    await los(); lauf(0.3); switchTo("t", "A"); h.notes.length = 0
    seek(4 * BAR + 480); lauf(1)
    expect(live()).toEqual({ now: "A", next: undefined })
    expect(toene().map((x) => x.split(":")[1]).slice(0, 2)).toEqual(["51", "52"])
  })
  it("Loop im Lauf aus- und eingeschaltet: was wartet, kommt trotzdem am Taktende", async () => {
    await los(lied(), { from: 0, to: BAR }); lauf(0.3); switchTo("t", "A"); setLoop(null); lauf(3)
    expect([live().now, toene().slice(0, 6)]).toEqual(["A", folge(0, 30, 50).slice(0, 6)]); sauber()
  })
})

describe("Live endet", () => {
  it("mit Stopp, der Transport hat danach wieder den Song", async () => {
    await los(); switchTo("t", "A"); lauf(3); stop()
    expect(useLive.getState().tracks).toEqual({})
    h.notes.length = 0; await play(); lauf(1)
    expect(toene().every((x) => Number(x.split(":")[1]) < 40)).toBe(true)
  })
  it("mit einem anderen Song, einer gelöschten oder eingefrorenen Spur und einem geleerten Platz", async () => {
    const enden: ((s: Song) => Song)[] = [
      (s) => ({ ...s, tracks: s.tracks.slice(1) }),
      (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, frozen: true }) as MidiTrack) }),
      (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, slots: { B: "b" } }) as MidiTrack) }),
    ]
    await los()
    for (const ende of enden) {
      switchTo("t", "A"); expect(live()).toBeDefined()
      st().change("x", ende); expect(live()).toBeUndefined()
      st().undo()
    }
    switchTo("t", "A"); expect(live()).toBeDefined()
    useStudio.setState({ song: lied({}, "s2"), status: "saved" })
    expect(live()).toBeUndefined()
  })
})

describe("im Stillstand", () => {
  it("gilt vom ersten Ton an, auch nach einem Sprung, „Song“ nimmt es zurück", async () => {
    await st().adopt("p1", lied())
    switchTo("t", "A"); expect(live()).toEqual({ now: "A", next: undefined })
    switchTo("t", null); expect(live()).toBeUndefined()
    switchTo("t", "B"); seek(BAR)
    await play(); start = h.ctx.currentTime + 0.1; lauf(1.1)
    expect(toene().slice(0, 2)).toEqual(["0:60", "1:61"])
  })
  it("leerer Platz, unbekannte und eingefrorene Spur: nichts passiert", async () => {
    await st().adopt("p1", lied({ frozen: true }))
    switchTo("t", "A"); switchTo("x", "C"); switchTo("weg", "A")
    expect(useLive.getState().tracks).toEqual({})
  })
  it("Position am Songende: Play beginnt vorn; Spur ohne Blöcke klingt über das Songende hinaus", async () => {
    const song = lied({ parts: [] })
    await st().adopt("p1", song); seek(1e9)
    switchTo("t", "A"); await play(); lauf(0.5)
    expect(playedPosition()).toBeLessThan(BAR)
    lauf(17)
    expect([usePlayer.getState().state, live().now]).toEqual(["playing", "A"])
    expect(toene().length).toBeGreaterThan(33)
  })
})
