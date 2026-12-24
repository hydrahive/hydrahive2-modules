// Launchpad mit echtem Transport und Ablaufplaner. Nachgebildet sind Motor, Kanalzüge der Audiospuren, Uhr und Zeitgeber.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  ticks: new Set<() => void>(), ctx: { currentTime: 0 }, notes: [] as [string, number, number, boolean][], events: [] as [string, unknown[], number][],
  mute: {} as Record<string, boolean>, size: 0, songs: 0, scheitert: false, resumed: 0,
}))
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
vi.mock("../engine/clipTracks", () => ({ ClipTracks: class { read(s: { tracks: { id: string; kind: string; mute: boolean }[] }) { for (const t of s.tracks) if (t.kind === "audio") h.mute[t.id] = t.mute; return [] } input() { return null } level() {} dispose() {} } }))
vi.mock("../engine/engine", () => ({
  createEngine: async () => {
    if (h.scheitert) throw new Error("gesperrt")
    return {
      setTracks: async (tracks: { id: string; mute: boolean }[], events: { events: unknown[] }[]) => {
        h.songs++
        for (const t of tracks) h.mute[t.id] = t.mute
        h.size = Math.max(h.size, ...events.map((e) => e.events.length))
        return false
      },
      event: (id: string, e: unknown[], time: number) => h.events.push([id, e.slice(1), time]), resetTrack: (id: string, time: number) => h.events.push([id, ["reset"], time]),
      tempo() {}, panic() {}, level: () => 0, input: () => null, dispose: async () => undefined,
      noteOn: (id: string, pitch: number, _v: number, time: number) => h.notes.push([id, pitch, time, true]),
      noteOff: (id: string, pitch: number, time: number) => h.notes.push([id, pitch, time, false]),
    }
  },
}))

import type { MidiEvent, MidiTrack, Note, Pattern, Song } from "../types"
import { setOnlyPads, startPad, startScene, stopAllPads, stopPad, useLaunchpad } from "./launchpad"
import { lockLive, switchTo, useLive } from "./live"
import { close, play, playedPosition, seek, setLoop, setOpenEnd, stop, usePlayer } from "./player"
import { useStudio } from "./store"

const BAR = 1920
const muster = (pitch: number, length = BAR, events: MidiEvent[] = []): Pattern => ({ name: "", kind: "drums", length, grid: { steps: 16, swing: 0 }, events, notes: Array.from({ length: length / 480 }, (_, i): Note => [i * 480, 240, pitch + i, 100]) })
const spur = (id: string, more: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, slots: { A: "a", B: "b" },
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" },
  parts: [{ id: `p${id}`, pattern_id: "p", tick_start: 0, length: 8 * BAR, offset: 0, mute: false }], ...more }) as MidiTrack
const lied = (tracks = [spur("t"), spur("x", { slots: { A: "a" } })], more: Partial<Song> = {}) => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster(30), a: muster(50), b: muster(60), c: muster(70, 3 * 480) }, tracks, ...more }) as unknown as Song
const audio = { id: "au", kind: "audio", gain_db: 0, pan: 0, mute: false, solo: false, clips: [{ id: "c", source_rel: "x.wav", t_start: 0, src_start: 0, src_end: 9, gain_db: 0 }] } as unknown as MidiTrack
const st = () => useStudio.getState()
const live = (id = "t") => useLive.getState().tracks[id]
const lauf = (s: number) => { const bis = h.ctx.currentTime + s; while (h.ctx.currentTime < bis - 1e-9) { h.ctx.currentTime += 0.025; for (const t of [...h.ticks]) t() } }
const warten = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
let start = 0
/** „Viertel:Ton“ je Anschlag, ein Viertel dauert 0,5 s */
const toene = (id = "t") => h.notes.filter((n) => n[0] === id && n[3]).map((n) => `${Math.round((n[2] - start) * 2000) / 1000}:${n[1]}`)
const folge = (von: number, ...erste: number[]) => erste.flatMap((e, t) => [0, 1, 2, 3].map((i) => `${von + t * 4 + i}:${e + i}`))
async function los(tat: () => void) { tat(); await warten(); start = h.ctx.currentTime + 0.1; lauf(0.1) }
function sauber() {
  const an = new Map<string, number>()
  for (const [id, pitch, , on] of [...h.notes].sort((a, b) => a[2] - b[2] || Number(a[3]) - Number(b[3]))) {
    const taste = `${id}/${pitch}`, zahl = (an.get(taste) ?? 0) + (on ? 1 : -1)
    an.set(taste, zahl)
    if (zahl < 0 || zahl > 1) throw new Error(`${taste}: ${zahl}`)
  }
}

beforeEach(async () => {
  vi.stubGlobal("AudioContext", class { get currentTime() { return h.ctx.currentTime } destination = {}; async resume() { h.resumed++ } async close() {} })
  stop(); lockLive(null); setOnlyPads(true)
  await st().close()
  useStudio.setState({ song: null, status: "saved", past: [], future: [] })
  close(); setLoop(null)
  Object.assign(h, { mute: {}, size: 0, songs: 0, scheitert: false, resumed: 0 })
  h.ticks.clear(); h.notes.length = 0; h.events.length = 0; h.ctx.currentTime = 0
})

describe("Pad und Stopp (T1)", () => {
  it("aus dem Stillstand sofort, noch im Klick; im Lauf am nächsten Taktende; Stopp macht still statt zum Song zurückzukehren", async () => {
    await st().adopt("p1", lied())
    startPad("t", "A")
    expect([h.resumed, usePlayer.getState().loading, useLaunchpad.getState().playing]).toEqual([1, true, true])
    await warten(); start = h.ctx.currentTime + 0.1; lauf(0.8)
    startPad("t", "B"); expect(live()).toEqual({ now: "A", next: "B" })
    lauf(2); stopPad("t"); expect(live()).toEqual({ now: "B", next: "stop" })
    lauf(6)
    expect([toene(), live(), usePlayer.getState().state]).toEqual([folge(0, 50, 60), { now: "stop", next: undefined }, "playing"]); sauber()
    startPad("t", "A"); lauf(2.5)
    expect(toene().slice(8, 10)).toEqual(["20:50", "21:51"])
  })
  it("mitten im Takt oder hinter dem Songende gestartet: Es beginnt mit Schritt 1; ein Song ohne Blöcke spielt auch", async () => {
    await st().adopt("p1", lied()); seek(BAR + 700)
    await los(() => startPad("t", "A")); lauf(0.6)
    expect([toene().slice(0, 2), playedPosition() < 2 * BAR]).toEqual([["0:50", "1:51"], true])
    stop(); lauf(1); h.notes.length = 0
    await st().adopt("p1", lied([spur("t", { parts: [] })], { id: "s2" }))
    await los(() => startPad("t", "A")); lauf(5)
    expect(toene().slice(0, 8)).toEqual(folge(0, 50, 50))
  })
  it("alle stoppen: nichts klingt mehr, die Wiedergabe läuft; Stopp der Wiedergabe beendet alles, danach spielt der Song", async () => {
    await st().adopt("p1", lied()); await los(() => startScene("A")); lauf(0.5); stopAllPads(); lauf(6)
    expect([toene(), toene("x"), usePlayer.getState().state]).toEqual([folge(0, 50), folge(0, 50), "playing"])
    stop(); expect([useLive.getState().tracks, useLaunchpad.getState().playing]).toEqual([{}, false])
    h.notes.length = 0; await los(() => void play()); lauf(1); seek(0); h.notes.length = 0; lauf(1)
    expect(toene().every((x) => Number(x.split(":")[1]) < 40)).toBe(true)
  })
  it("leerer Platz, eingefrorene Spur und Stopp im Stillstand starten nichts; scheitert der Ton, ist alles wieder aus", async () => {
    await st().adopt("p1", lied([spur("t"), spur("x", { frozen: true })]))
    startPad("t", "C"); startPad("x", "A"); stopPad("t"); stopAllPads(); startScene("H"); await warten()
    expect([h.resumed, useLaunchpad.getState().playing, useLive.getState().tracks]).toEqual([0, false, {}])
    h.scheitert = true; startPad("t", "A"); await warten()
    expect([useLaunchpad.getState().playing, useLive.getState().tracks, usePlayer.getState().loading]).toEqual([false, {}, false])
    h.scheitert = false; startPad("t", "A"); stop(); await warten()
    expect([useLaunchpad.getState().playing, useLive.getState().tracks, usePlayer.getState().state]).toEqual([false, {}, "stopped"])
  })
})

describe("Nur Pads (T2)", () => {
  const vier = () => lied([spur("t"), spur("x"), spur("eis", { frozen: true }), audio])
  it("an: Spuren ohne Pad schweigen, auch Audio und eingefrorene; Song, Verlauf und Speichern merken nichts", async () => {
    await st().adopt("p1", vier()); const { song } = st()
    await los(() => startPad("t", "A")); lauf(5)
    expect([toene("x"), h.mute]).toEqual([[], { t: false, x: false, eis: true, au: true }])
    expect([st().song === song, st().past.length, st().status]).toEqual([true, 0, "saved"])
    stop(); expect(h.mute).toEqual({ t: false, x: false, eis: false, au: false })
  })
  it("im Lauf aus und wieder an: Der Song kommt am Taktende und geht wieder, von Hand Gestopptes bleibt still", async () => {
    await st().adopt("p1", vier()); await los(() => startPad("t", "A")); lauf(0.5)
    setOnlyPads(false); lauf(1); expect([toene("x"), h.mute.au]).toEqual([[], true])
    lauf(1.2); expect([toene("x").slice(0, 2), h.mute.au, h.mute.eis]).toEqual([["4:30", "5:31"], false, false])
    setOnlyPads(true); lauf(4); expect([toene("x"), h.mute.au]).toEqual([folge(4, 30), true])
    stopPad("x"); setOnlyPads(false); lauf(5)
    expect([toene("x").length, h.mute.au]).toEqual([4, false]); sauber()
  })
  it("vorher ausgeschaltet: Die anderen Spuren spielen den Song von Anfang an", async () => {
    await st().adopt("p1", vier()); setOnlyPads(false); await los(() => startPad("t", "A")); lauf(3)
    expect([toene("x").slice(0, 5), h.mute.au]).toEqual([folge(0, 30, 30).slice(0, 5), false])
  })
  it("Die Spur, die aufnimmt, spielt den Song und nimmt keinen Pad an, danach schweigt sie wieder", async () => {
    await st().adopt("p1", lied()); await los(() => startPad("t", "A")); lauf(0.5)
    lockLive("x"); startPad("x", "A"); lauf(2.4); expect(toene("x").slice(0, 2)).toEqual(["4:30", "5:31"])
    startScene("B"); stopAllPads(); lauf(2); expect(toene("x").length).toBeGreaterThan(4)
    lockLive(null); lauf(2.2); const zahl = toene("x").length; lauf(4)
    expect(toene("x")).toHaveLength(zahl)
  })
})

describe("Szene (T3)", () => {
  it("alle Spuren im selben Takt, leere Plätze schweigen, ein neuer Stand für alle", async () => {
    await st().adopt("p1", lied([spur("t"), spur("x", { slots: { A: "a" } }), spur("y", { delay_ms: 60 })]))
    await los(() => startScene("A")); lauf(0.5); h.songs = 0
    startScene("B"); expect(h.songs).toBe(1)
    lauf(4)
    expect([toene().slice(0, 8), toene("x"), toene("y").slice(0, 8)]).toEqual([folge(0, 50, 60), folge(0, 50), folge(0, 50, 60).map((x) => x.replace(/^(\d+)/, "$1.12"))])
  })
  it.each([1.62, 1.66, 1.7, 1.74, 1.78, 1.82, 1.9])("%s s nach dem Start gedrückt: auch mit Zeitversatz schalten alle im selben Takt", async (wann) => {
    await st().adopt("p1", lied([spur("t"), spur("y", { delay_ms: 100 }), spur("z", { delay_ms: -100 })]))
    await los(() => startScene("A")); lauf(wann); startScene("B"); lauf(5)
    const wechsel = ["t", "y", "z"].map((id) => toene(id).findIndex((x) => x.endsWith(":60")))
    expect(new Set(wechsel).size, String(wechsel)).toBe(1); sauber()
  })
})

describe("endlos (T4)", () => {
  /** Prüft jeden Anschlag: Der n-te liegt genau auf dem n-ten Viertel und hat den richtigen Ton. */
  const imTakt = (id: string, ton: (i: number) => number, viertel = 0.5) => {
    const an = h.notes.filter((n) => n[0] === id && n[3])
    const falsch = an.findIndex(([, pitch, time], i) => pitch !== ton(i) || Math.abs(time - start - i * viertel) > 1e-6)
    expect([falsch, falsch < 0 ? null : an[falsch]]).toEqual([-1, null])
    return an.length
  }
  it("10 Minuten: jeder Ton an seinem Platz, keiner doppelt, der Aufwand wächst nicht", async () => {
    await st().adopt("p1", lied([spur("t"), spur("x", { slots: { A: "c" } })]))
    await los(() => startScene("A")); lauf(60); const [frueh] = [h.size]; h.size = 0; lauf(540)
    expect(imTakt("t", (i) => 50 + (i % 4))).toBeGreaterThanOrEqual(1200)
    expect(imTakt("x", (i) => 70 + (i % 3))).toBeGreaterThanOrEqual(1200)
    expect([usePlayer.getState().state, h.size <= frueh * 1.1, h.size < 1000]).toEqual(["playing", true, true]); sauber()
  }, 60_000)
  it("lange Töne, Regler und Wahrscheinlichkeit: Beim Weiterschreiben bricht nichts ab und fällt nichts anders", async () => {
    const lang: Pattern = { ...muster(50, 8 * BAR, [[0, "cc", 0, 0], [0, "program", 5], [960, "cc", 74, 90]]), notes: [[0, 8 * BAR, 40, 100], ...Array.from({ length: 32 }, (_, i): Note => [i * 480, 240, 80, 90, { p: 0.5 }])] }
    const s = lied(); s.patterns.a = lang
    await st().adopt("p1", s); await los(() => startPad("t", "A")); lauf(200); sauber()
    expect(h.notes.filter((n) => n[0] === "t" && n[1] === 40 && n[3]).map((n) => Math.round((n[2] - start) * 1000) / 1000)).toEqual(Array.from({ length: 13 }, (_, i) => i * 16))
    const zufall = h.notes.filter((n) => n[1] === 80 && n[3]).length
    expect(zufall).toBeGreaterThan(150); expect(zufall).toBeLessThan(250)
    expect(h.events.filter(([id, e, time]) => id === "t" && e[0] === "reset" && time > start + 1)).toEqual([])
  })
  it("am Songende geht es weiter, auch wenn eine Aufnahme dazwischen ihr offenes Ende zurückgibt", async () => {
    await st().adopt("p1", lied()); await los(() => startPad("t", "A"))
    setOpenEnd(true); lauf(5); setOpenEnd(false); lauf(30)
    expect([usePlayer.getState().state, imTakt("t", (i) => 50 + (i % 4)) >= 70]).toEqual(["playing", true])
  })
  it("Loop: beginnt nach jedem Sprung neu, umgeschaltet wird sauber, ohne Loop geht es weiter", async () => {
    await st().adopt("p1", lied()); setLoop({ from: 0, to: 2 * BAR })
    await los(() => startPad("t", "A")); lauf(120); startPad("t", "B"); lauf(8); setLoop(null); lauf(70)
    const an = h.notes.filter((n) => n[0] === "t" && n[3])
    expect(an.every(([, , time], i) => Math.abs(time - start - i * 0.5) < 1e-6)).toBe(true)
    expect([an.length > 390, an.findIndex((n) => n[1] === 60) % 4, new Set(an.slice(-40).map((n) => n[1])).has(63)]).toEqual([true, 0, true]); sauber()
  })
  it("Springen, auch hinter das Songende, und neues Tempo im Lauf", async () => {
    await st().adopt("p1", lied()); await los(() => startPad("t", "A")); lauf(2)
    h.notes.length = 0; seek(100 * BAR + 480); lauf(2)
    expect([toene().map((x) => x.split(":")[1]).slice(0, 3), playedPosition() > 100 * BAR, live()?.now]).toEqual([["51", "52", "53"], true, "A"])
    st().change("tempo", (s) => ({ ...s, tempo_map: [{ tick: 0, bpm: 240 }] })); lauf(1); h.notes.length = 0; lauf(100)
    const an = h.notes.filter((n) => n[0] === "t" && n[3])
    expect(an.every((n, i) => i === 0 || (Math.abs(n[2] - an[i - 1][2] - 0.25) < 1e-6 && n[1] === 50 + ((an[0][1] - 50 + i) % 4)))).toBe(true)
    expect(an.length).toBeGreaterThan(395)
  })
  it("Songwechsel, geleerter Platz, gelöschte und neue Spur im Lauf", async () => {
    await st().adopt("p1", lied()); await los(() => startScene("A")); lauf(1)
    st().change("a", (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === "x" ? { ...t, slots: {} } : t)) as Song["tracks"] })); expect(live("x")?.now).toBe("stop")
    st().change("b", (s) => ({ ...s, tracks: [...s.tracks, spur("neu")] })); lauf(3); expect([toene("neu"), live("neu")?.now]).toEqual([[], "stop"])
    st().change("c", (s) => ({ ...s, tracks: s.tracks.filter((t) => t.id !== "x") })); expect(live("x")).toBeUndefined()
    useStudio.setState({ song: lied(undefined, { id: "s9" }), status: "saved" })
    expect([useLive.getState().tracks, useLaunchpad.getState().playing, usePlayer.getState().state]).toEqual([{}, false, "stopped"])
  })
  it("viel umgeschaltet: Der Plan wächst nicht; die Knöpfe im Fenster gehen weiter wie bisher", async () => {
    await st().adopt("p1", lied()); await los(() => startPad("t", "A")); h.size = 0
    for (let i = 0; i < 60; i++) { startPad("t", i % 2 ? "A" : "B"); lauf(2) }
    expect(h.size).toBeLessThan(1000); sauber()
    switchTo("x", null); lauf(4); expect(live("x")).toBeUndefined()
    switchTo("t", null); lauf(4); expect(live("t")).toBeUndefined()
  })
})
