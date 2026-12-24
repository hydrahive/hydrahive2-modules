// Mitschnitt vom Launchpad mit echtem Transport und Ablaufplaner, nachgebildet wie in launchpad.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  ticks: new Set<() => void>(), ctx: { currentTime: 0 }, notes: [] as [string, number, number, boolean][], events: [] as [string, unknown[], number][],
  mute: {} as Record<string, boolean>, size: 0, songs: 0, scheitert: false, resumed: 0, saved: [] as unknown[],
}))
vi.mock("../api", () => ({ tonstudioApi: { saveSong: async (_p: string, s: { version: number }) => { h.saved.push(s); return { ...s, version: s.version + 1 } } } }))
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
import { flattenSong } from "../core/flatten"
import { seededRandom } from "../core/random"
import { startCapture, stopCapture, useCapture } from "./launchCapture"
import { recordPad } from "./launchRecord"
import { setOnlyPads, startPad, startScene, stopAllPads, stopPad } from "./launchpad"
import { lockLive } from "./live"
import { close, heardAt, play, position, seek, setLoop, stop, usePlayer } from "./player"
import { playIn } from "./record/playIn"
import { startRecording, stopRecording } from "./record/recorder"
import { useStudio } from "./store"

const BAR = 1920
const muster = (pitch: number, length = BAR, events: MidiEvent[] = []): Pattern => ({ name: "", kind: "drums", length, grid: { steps: 16, swing: 0 }, events, notes: Array.from({ length: length / 480 }, (_, i): Note => [i * 480, 240, pitch + i, 100]) })
const spur = (id: string, more: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, slots: { A: "a", B: "b" },
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" },
  parts: [{ id: `p${id}`, pattern_id: "p", tick_start: 0, length: 8 * BAR, offset: 0, mute: false }], ...more }) as MidiTrack
const lied = (tracks = [spur("t"), spur("x", { slots: { A: "a" } })], more: Partial<Song> = {}) => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster(30, 8 * BAR), a: muster(50), b: muster(60), c: muster(70, 3 * 480) }, tracks, ...more }) as unknown as Song
const st = () => useStudio.getState()
const lauf = (s: number) => { const bis = h.ctx.currentTime + s; while (h.ctx.currentTime < bis - 1e-9) { h.ctx.currentTime += 0.025; for (const t of [...h.ticks]) t() } }
const warten = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
let start = 0
/** „Viertel:Ton“ je Anschlag, ein Viertel dauert 0,5 s */
const toene = (id = "t") => h.notes.filter((n) => n[0] === id && n[3]).map((n) => `${Math.round((n[2] - start) * 2000) / 1000}:${n[1]}`)
async function los(tat: () => void) { tat(); await warten(); start = h.ctx.currentTime + 0.1; lauf(0.1) }
/** Blöcke der Spur in Takten: „Pattern Anfang+Länge“, mit Versatz „@“ */
const bloecke = (id = "t") => (st().song!.tracks.find((t) => t.id === id) as MidiTrack).parts.map((p) => `${p.pattern_id} ${p.tick_start / BAR}+${p.length / BAR}${p.offset ? `@${p.offset / BAR}` : ""}`).sort()
/** Töne des Songs, wie `toene` */
const imSong = (id: string, bis: number) => flattenSong(st().song!).find((t) => t.trackId === id)!.events
  .flatMap((e) => (e.type === "on" && e.time < bis ? [`${Math.round(e.time * 2000) / 1000}:${e.pitch}`] : []))
const vor = (all: string[], viertel: number) => all.filter((x) => Number(x.split(":")[0]) < viertel)
/** Öffnet einen Song, ohne den vorigen zu speichern */
async function oeffne(song: Song) { useStudio.setState({ song: null, status: "saved", past: [], future: [] }); await st().adopt("p1", song) }
const schritte = () => st().past.map((x) => x.label)

beforeEach(async () => {
  vi.stubGlobal("AudioContext", class { get currentTime() { return h.ctx.currentTime } destination = {}; async resume() { h.resumed++ } async close() {} })
  stopRecording(); stop(); stopCapture(); lockLive(null); setOnlyPads(true)
  await st().close()
  useStudio.setState({ song: null, status: "saved", past: [], future: [] })
  close(); setLoop(null)
  Object.assign(h, { mute: {}, size: 0, songs: 0, scheitert: false, resumed: 0, saved: [] })
  h.ticks.clear(); h.notes.length = 0; h.events.length = 0; h.ctx.currentTime = 0
})

describe("Mitschnitt (T8)", () => {
  it("Umschaltstellen auf den Tick, ein Schritt im Verlauf, und der Song klingt danach wie gespielt", async () => {
    await oeffne(lied([spur("t"), spur("x", { slots: { A: "a" } }), spur("y", { delay_ms: 60, slots: { A: "c", B: "b" } })]))
    const { song } = st()
    startCapture(); expect(useCapture.getState().running).toBe(true)
    await los(() => startScene("A")); lauf(2.7); startScene("B"); lauf(2.7); stopPad("y"); startPad("x", "A"); lauf(3.3)
    expect([st().song === song, schritte()]).toEqual([true, []])
    // 8,7 s = 4,35 Takte: Es endet am vierten Taktstrich
    stop()
    expect([schritte(), useCapture.getState().running]).toEqual([["launch_capture"], false])
    expect([bloecke(), bloecke("x"), bloecke("y")]).toEqual([["a 0+2", "b 2+2", "p 4+4@4"], ["a 0+2", "a 3+1", "p 4+4@4"], ["b 2+1", "c 0+2", "p 4+4@4"]])
    for (const id of ["t", "x", "y"]) { expect(vor(toene(id), 16).length).toBeGreaterThan(8); expect(vor(imSong(id, 99), 16)).toEqual(vor(toene(id), 16)) }
    expect(st().song!.patterns).toBe(song!.patterns)
    st().undo(); expect(st().song!.tracks).toEqual(song!.tracks)
  })
  it("40 zufällige Auftritte: Der Song klingt danach Ton für Ton wie gespielt", async () => {
    let verglichen = 0
    for (let nr = 1; nr <= 40; nr++) {
      const zufall = seededRandom(nr), eins = <T,>(all: readonly T[]) => all[Math.floor(zufall() * all.length)]
      await oeffne(lied([spur("t", { slots: { A: "a", B: "c" } }), spur("x", { delay_ms: 60 }), spur("y", { slots: { B: "c" } })], { id: `s${nr}` }))
      h.notes.length = 0; setOnlyPads(zufall() < 0.5); startCapture(); await los(() => startPad("t", "A"))
      for (let i = 0; i < 12; i++) {
        lauf(0.1 + zufall() * 3); const id = eins(["t", "x", "y"])
        eins([() => startPad(id, eins(["A", "B"])), () => startPad(id, eins(["A", "B"])), () => stopPad(id), () => startScene(eins(["A", "B"])), stopAllPads])()
      }
      lauf(1); const ende = Math.round(position() / BAR) * 4; stop()
      expect(schritte()).toEqual(["launch_capture"])
      for (const id of ["t", "x", "y"]) {
        const gespielt = vor(toene(id), Math.min(ende, position() / 480))
        expect(vor(imSong(id, 99), Math.min(ende, position() / 480)), `Auftritt ${nr}, Spur ${id}`).toEqual(gespielt)
        verglichen += gespielt.length
      }
    }
    expect(verglichen).toBeGreaterThan(2000)
  })
  it("beendet im Lauf: Die Wiedergabe geht weiter, ein wartender Wechsel zählt nicht", async () => {
    await oeffne(lied()); await los(() => startPad("t", "A")); lauf(1.9)
    startCapture(); lauf(3.7); startPad("t", "B"); lauf(0.1); stopCapture()
    expect([usePlayer.getState().state, schritte(), bloecke(), bloecke("x")]).toEqual(["playing", ["launch_capture"], ["a 1+2", "p 0+1", "p 3+5@3"], ["p 0+1", "p 3+5@3"]])
    h.notes.length = 0; lauf(3); expect(toene().slice(-4).map((x) => x.split(":")[1]).sort()).toEqual(["60", "61", "62", "63"])
    stop(); expect(schritte()).toHaveLength(1)
  })
  it("„Nur Pads“ aus: Spuren, die den Song weiterspielen, bleiben dieselben Objekte, ebenso die, die aufnimmt", async () => {
    await oeffne(lied()); setOnlyPads(false); const x = st().song!.tracks[1]
    startCapture(); await los(() => startPad("t", "B")); lauf(4); stop()
    expect([bloecke(), st().song!.tracks[1] === x]).toEqual([["b 0+2", "p 2+6@2"], true])
    setOnlyPads(true); lockLive("x"); startCapture(); seek(0); await los(() => startPad("t", "A")); lauf(2); stop()
    expect([bloecke(), st().song!.tracks[1] === x]).toEqual([["a 0+1", "b 1+1", "p 2+6@2"], true])
  })
  it("ohne gespielten Pad ändert sich nichts, auch wenn alles still war", async () => {
    await oeffne(lied()); const { song } = st()
    startCapture(); stopCapture(); startCapture(); await los(() => void play()); lauf(3); stopAllPads(); lauf(3); stop()
    expect([st().song === song, schritte(), useCapture.getState().running]).toEqual([true, [], false])
  })
  it("hinter dem Songende wird der Song länger; kürzer als ein halber Takt gespielt, zählt der ganze", async () => {
    await oeffne(lied([spur("t"), spur("x")])); startCapture(); await los(() => startPad("t", "A")); lauf(24); stop()
    expect(bloecke()).toEqual(["a 0+12"])
    await oeffne(lied(undefined, { id: "s2" })); startCapture(); await los(() => startPad("t", "A")); lauf(0.5); stop()
    expect(bloecke()).toEqual(["a 0+1", "p 1+7@1"])
  })
  it.each([0, 60, -60])("Loop: Der letzte Durchlauf zählt, so weit er kam (Zeitversatz %s ms)", async (delay_ms) => {
    await oeffne(lied([spur("t", { delay_ms })])); setLoop({ from: BAR, to: 3 * BAR }); seek(BAR); startCapture()
    await los(() => startPad("t", "A")); lauf(2.5); startPad("t", "B"); lauf(3.6)
    // Zweiter Durchlauf: B von vorn, beendet nach etwas mehr als einem Takt
    stop(); expect(bloecke()).toEqual(["a 2+1", "b 1+1", "p 0+1", "p 3+5@3"])
  })
  it("Loop: Drücken direkt nach dem Sprung verschiebt keine Umschaltstelle", async () => {
    for (let ms = 0; ms <= 200; ms += 20) {
      await oeffne(lied([spur("t")], { id: `s${ms}` })); setLoop({ from: 0, to: 2 * BAR }); startCapture()
      await los(() => startPad("t", "A")); lauf(3.9 + ms / 1000); startPad("t", "B"); lauf(5.8 - ms / 1000); stop()
      const parts = (st().song!.tracks[0] as MidiTrack).parts
      expect(parts.every((p) => p.tick_start % BAR === 0 && p.length % BAR === 0 && p.offset % BAR === 0), `${ms} ms: ${bloecke()}`).toBe(true)
      expect(parts.filter((p) => p.pattern_id === "p").map((p) => p.tick_start)).toEqual([2 * BAR])
    }
  })
  it.each([[5 * BAR + 100, ["a 0+1", "a 5+2", "p 1+4@1", "p 7+1@7"]], [0, ["a 0+2", "p 2+6@2"]]] as const)("Springen nach %s: Dazwischen bleibt der Song, wie er ist", async (ziel, soll) => {
    await oeffne(lied()); startCapture(); await los(() => startPad("t", "A")); lauf(2.2); seek(ziel); lauf(3.9); stop()
    expect([bloecke(), schritte()]).toEqual([soll, ["launch_capture"]])
  })
  it("Taktwechsel: Es endet am Taktstrich der Taktkarte; Umschalten über Minuten geht nicht verloren", async () => {
    await oeffne(lied(undefined, { signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: BAR, num: 3, den: 4 }] }))
    startCapture(); await los(() => startPad("t", "A")); lauf(4.7); stop()
    expect(bloecke()[0]).toBe("a 0+2.5")
    await oeffne(lied([spur("t")], { id: "s2" })); startCapture(); await los(() => startPad("t", "A"))
    for (let i = 0; i < 100; i++) { lauf(i ? 2 : 1); startPad("t", i % 2 ? "A" : "B") }
    stop(); const parts = (st().song!.tracks[0] as MidiTrack).parts
    expect([parts.length, parts.every((p, i) => p.tick_start === i * BAR && p.length === BAR && p.offset === 0 && p.pattern_id === "ab"[i % 2])]).toEqual([100, true])
  })
  it("Songwechsel: Der Mitschnitt kommt vorher in den alten Song und wird gespeichert", async () => {
    await oeffne(lied()); startCapture(); await los(() => startPad("t", "A")); lauf(3)
    await st().adopt("p1", lied(undefined, { id: "s2" }))
    expect([useCapture.getState().running, schritte(), bloecke()]).toEqual([false, [], ["p 0+8"]])
    const alt = h.saved.at(-1) as Song
    expect([alt.id, (alt.tracks[0] as MidiTrack).parts.map((p) => [p.pattern_id, p.tick_start])]).toEqual(["s1", [["p", BAR], ["a", 0]]])
  })
  it("Gibt es einen gespielten Platz nicht mehr, bleiben dort die Blöcke, statt zu verschwinden", async () => {
    await oeffne(lied())
    startCapture(); await los(() => startScene("A")); lauf(2)
    st().change("a", (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === "t" ? { ...t, slots: {} } : t)) as Song["tracks"] })); stop()
    expect([bloecke(), bloecke("x"), position() > 0]).toEqual([["p 0+8"], ["a 0+1", "p 1+7@1"], true])
  })
  it("Belegen im Lauf rückgängig gemacht: Der Song ist wie vorher, auch auf Spuren, die nur geschwiegen haben", async () => {
    await oeffne(lied([spur("t", { slots: undefined }), spur("x", { slots: undefined })])); const { tracks } = st().song!
    st().change("launch_fill", (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === "t" ? { ...t, slots: { A: "a" } } : t)) as Song["tracks"] }))
    startCapture(); await los(() => startPad("t", "A")); lauf(6); st().undo(); lauf(1); stop()
    expect([st().song!.tracks, useCapture.getState().outcome]).toEqual([tracks, "kept"])
  })
})

describe("Aufnahme während des Mitschnitts", () => {
  /** Ton 90 kurz angeschlagen, dann Aufnahme und Mitschnitt beendet: Steht er im Song? */
  const spiele = (id: string) => { playIn(id, { type: "on", pitch: 90, velocity: 90, time: heardAt() }); lauf(0.2); playIn(id, { type: "off", pitch: 90, time: heardAt() }) }
  const neunzig = (id: string) => imSong(id, 99).filter((x) => x.endsWith(":90")).length
  it.each([
    ["Spur ohne Pad", "x", null, 1, 0.5], ["Spur ohne Pad, mit Loop", "x", { from: 0, to: 2 * BAR }, 1, 5], ["Spur mit laufendem Pad", "t", null, 0.3, 0.5], ["Spur mit Pad und Loop", "t", { from: 0, to: 2 * BAR }, 0.3, 5],
  ] as const)("%s: Das Eingespielte bleibt im Song", async (_, id, loop, nach, danach) => {
    await oeffne(lied()); setLoop(loop && { ...loop }); startCapture()
    await los(() => startPad("t", "A")); lauf(2.1); await startRecording(id); lauf(nach); spiele(id); lauf(danach); stopRecording()
    expect(neunzig(id)).toBe(1)
    // Danach läuft der Pad wieder, im Loop auch über die Stelle, an der eingespielt wurde
    startPad("t", "A"); lauf(8.2); stopCapture()
    expect([neunzig(id), schritte()]).toEqual([1, ["record", "launch_capture"]])
    expect(bloecke().some((x) => x.startsWith("a "))).toBe(true)
    st().undo(); expect(neunzig(id)).toBe(1)
  })
  it("endet beides mit dem Stopp, bleibt auch beides", async () => {
    await oeffne(lied()); startCapture(); await los(() => startPad("t", "A")); lauf(2.1); await startRecording("x"); lauf(0.5); spiele("x"); lauf(3); stop()
    expect([neunzig("x"), bloecke()[0]]).toEqual([1, "a 0+3"])
  })
  it.each([["Stopp der Wiedergabe", () => stop()], ["Mitschnitt zuerst beendet", () => stopCapture()], ["Aufnahme zuerst beendet", () => { stopRecording(); stopCapture() }]] as const)("%s: Im aufgenommenen Takt bleiben auch die alten Noten", async (_, ende) => {
    await oeffne(lied()); startCapture(); await los(() => startPad("t", "A")); lauf(2.1); await startRecording("x"); lauf(0.5); spiele("x"); lauf(3.2); ende()
    // Takt 2 ist bespielt: vier alte Viertel und der neue Ton. Takt 1 war still.
    expect(vor(imSong("x", 99), 8).map((x) => x.split(":")[1]).sort()).toEqual(["34", "35", "36", "37", "90"])
    expect([schritte(), useCapture.getState().running]).toEqual([["record", "launch_capture"], false])
  })
  it("Neues Tempo im Lauf: Die Blöcke liegen trotzdem auf den Taktstrichen", async () => {
    await oeffne(lied()); startCapture(); await los(() => startPad("t", "A")); lauf(2.5)
    st().change("tempo", (s) => ({ ...s, tempo_map: [{ tick: 0, bpm: 150 }] })); startPad("t", "B"); lauf(4); stop()
    const parts = (st().song!.tracks[0] as MidiTrack).parts
    expect([parts.every((p) => p.tick_start % BAR === 0 && p.length % BAR === 0), new Set(parts.map((p) => p.pattern_id))]).toEqual([true, new Set(["a", "b", "p"])])
  })
  it("Auch von Hand Geändertes überschreibt der Mitschnitt nicht", async () => {
    await oeffne(lied()); startCapture(); await los(() => startPad("t", "A")); lauf(4.1)
    st().change("n", (s) => ({ ...s, patterns: { ...s.patterns, n: { ...muster(90), notes: [[0, 240, 90, 100]] } }, tracks: s.tracks.map((t) => (t.id === "x" ? { ...t, parts: [{ id: "neu", pattern_id: "n", tick_start: BAR, length: BAR, offset: 0, mute: false }] } : t)) as Song["tracks"] }))
    lauf(4); stop(); expect([neunzig("x"), bloecke()[0]]).toEqual([1, "a 0+4"])
  })
})

it("Songwechsel während einer Aufnahme in ein Pad: Erst kommt das Pattern in den alten Song, dann der Mitschnitt", async () => {
  await oeffne(lied()); startCapture(); await los(() => startPad("x", "A")); lauf(0.5); recordPad("t", "C"); lauf(2)
  playIn("t", { type: "on", pitch: 90, velocity: 90, time: heardAt() }); lauf(0.3); playIn("t", { type: "off", pitch: 90, time: heardAt() }); lauf(1.5)
  await st().adopt("p1", lied(undefined, { id: "s2" }))
  const alt = h.saved.at(-1) as Song, t = alt.tracks[0] as MidiTrack
  expect([alt.id, alt.patterns[t.slots!.C!].notes.map((n) => n[2]), (alt.tracks[1] as MidiTrack).parts.map((p) => p.pattern_id)]).toEqual(["s1", [90], ["p", "a"]])
})
