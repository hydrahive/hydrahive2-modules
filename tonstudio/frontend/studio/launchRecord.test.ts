// Aufnahme in einen Launchpad-Platz mit echtem Transport und Ablaufplaner, nachgebildet wie in launchpad.test.ts.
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
vi.mock("../engine/click", () => ({ Click: class { map = []; settings = { on: false, gainDb: 0, countInBars: 0 }; set(s: never) { this.settings = s } plan() {} stop() {} begin() {} countIn() {} dispose() {} } }))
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
      tempo() {}, panic() {}, level: () => 0, input: () => ({}), dispose: async () => undefined,
      noteOn: (id: string, pitch: number, _v: number, time: number) => h.notes.push([id, pitch, time, true]),
      noteOff: (id: string, pitch: number, time: number) => h.notes.push([id, pitch, time, false]),
    }
  },
}))

import { seededRandom } from "../core/random"
import type { MidiEvent, MidiTrack, Note, Pattern, Song } from "../types"
import { startCapture, stopCapture, useCapture } from "./launchCapture"
import { setOnlyPads, startPad, startScene, stopAllPads, stopPad } from "./launchpad"
import { lockLive, useLive } from "./live"
import { cancelPadRecording, recordPad, stopPadRecording, usePadRecorder } from "./launchRecord"
import { useEditNotice } from "./blockActions"
import { close, heardAt, seek, setClick, setLoop, stop, usePlayer } from "./player"
import { playIn } from "./record/playIn"
import { captureLast, startRecording, stopRecording } from "./record/recorder"
import { setRecordOptions, useRecorder } from "./record/recorderState"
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
const warten = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
/** Lässt die Uhr laufen, wie im Browser mit Pausen für alles Aufgeschobene */
let schritt = () => 0.025
async function lauf(s: number) {
  const ziel = h.ctx.currentTime + s
  while (h.ctx.currentTime < ziel - 1e-9) { h.ctx.currentTime = Math.min(ziel, h.ctx.currentTime + schritt()); for (const t of [...h.ticks]) t(); await warten() }
}
let start = 0
/** „Viertel:Ton“ je Anschlag, ein Viertel dauert 0,5 s */
const toene = (id = "t") => h.notes.filter((n) => n[0] === id && n[3]).map((n) => `${Math.round((n[2] - start) * 2000) / 1000}:${n[1]}`)
async function los(tat: () => void) { tat(); await warten(); start = h.ctx.currentTime + 0.1; await lauf(0.1) }
/** Blöcke der Spur in Takten: „Pattern Anfang+Länge“, mit Versatz „@“ */
const bloecke = (id = "t") => (st().song!.tracks.find((t) => t.id === id) as MidiTrack).parts.map((p) => `${p.pattern_id} ${p.tick_start / BAR}+${p.length / BAR}${p.offset ? `@${p.offset / BAR}` : ""}`).sort()
/** Öffnet einen Song, ohne den vorigen zu speichern */
async function oeffne(song: Song) { useStudio.setState({ song: null, status: "saved", past: [], future: [] }); await st().adopt("p1", song) }
const schritte = () => st().past.map((x) => x.label)

beforeEach(async () => {
  vi.stubGlobal("AudioContext", class { baseLatency = 0; get currentTime() { return h.ctx.currentTime } destination = {}; async resume() { h.resumed++ } async close() {} })
  cancelPadRecording(); stopRecording(); stop(); stopCapture(); setRecordOptions({ delayMs: 0, quantize: undefined }); setClick({ on: false, gainDb: 0, countInBars: 0 }); lockLive(null); setOnlyPads(true)
  await st().close()
  useStudio.setState({ song: null, status: "saved", past: [], future: [] })
  close(); setLoop(null)
  Object.assign(h, { mute: {}, size: 0, songs: 0, scheitert: false, resumed: 0 })
  h.ticks.clear(); h.notes.length = 0; h.events.length = 0; h.ctx.currentTime = 0
})

/** Bis `s` Sekunden nach dem Start, ein Takt dauert 2 s */
const bis = (s: number) => lauf(start + s - h.ctx.currentTime)
const an = (pitch: number, id = "t") => playIn(id, { type: "on", pitch, velocity: 90, time: heardAt() })
const aus = (pitch: number, id = "t") => playIn(id, { type: "off", pitch, time: heardAt() })
async function ton(pitch: number, von: number, zu: number, id = "t") { await bis(von); an(pitch, id); await bis(zu); aus(pitch, id) }
const pad = () => usePadRecorder.getState()
const muster_ = (slot: "A" | "B" | "C" = "C", id = "t") => { const s = st().song!, p = s.patterns[(s.tracks.find((t) => t.id === id) as MidiTrack).slots?.[slot] ?? ""]; return p && [p.length / BAR, p.notes.map((n) => n.slice(0, 3))] }
/** Wann ein Ton angeschlagen wurde, in Sekunden ab dem Start */
const schlaege = (pitch: number, id = "t") => h.notes.filter((n) => n[0] === id && n[1] === pitch && n[3]).map((n) => Math.round((n[2] - start) * 1000) / 1000)
/** Startet A auf „x“ und nimmt ab Takt 2 auf „t“ in Platz C auf. */
async function laufend(song = lied()) { await oeffne(song); await los(() => startPad("x", "A")); await bis(0.5); recordPad("t", "C") }

describe("Aufnahme in einen leeren Platz (T12)", () => {
  it("im Lauf: wartet, nimmt ab dem Taktende auf, endet am Taktende und spielt ohne Lücke weiter; die anderen laufen durch", async () => {
    await laufend(); const { song } = st()
    expect(pad()).toEqual({ state: "waiting", trackId: "t", slot: "C" })
    await ton(90, 1, 1.5)
    await bis(2.1); expect(pad().state).toBe("recording")
    await ton(80, 2.5, 3); await ton(82, 4, 4.5); await bis(5)
    expect([st().song === song, schritte()]).toEqual([true, []])
    recordPad("t", "C"); expect(pad()).toEqual({ state: "ending", trackId: "t", slot: "C" })
    await ton(84, 5.8, 5.9); await bis(12.4)
    expect([muster_(), schritte(), pad()]).toEqual([[2, [[480, 480, 80], [1920, 480, 82], [3648, 96, 84]]], ["launch_record"], { state: "off", trackId: null, slot: null }])
    expect([schlaege(80), schlaege(82), schlaege(84), schlaege(90)]).toEqual([[2.5, 6.5, 10.5], [4, 8, 12], [5.8, 9.8], [1]])
    expect(toene("x").slice(0, 24)).toEqual(Array.from({ length: 24 }, (_, i) => `${i}:${50 + (i % 4)}`))
    expect(useLive.getState().tracks.t).toEqual({ now: "C", next: undefined })
    const [vor_, nach] = [song!, st().song!].map((s) => s.tracks.map((t) => (t as MidiTrack).parts))
    expect(nach.every((p, i) => p === vor_[i])).toBe(true)
    st().undo(); expect(muster_()).toBeUndefined()
  })
  it("aus dem Stillstand: startet noch im Klick und nimmt sofort auf; ein etwas zu früher Ton liegt auf Schritt 1", async () => {
    await oeffne(lied()); seek(700); recordPad("t", "C")
    expect([h.resumed, usePlayer.getState().loading, pad().state]).toEqual([1, true, "waiting"])
    await warten(); start = h.ctx.currentTime + 0.1
    await ton(80, -0.05, 0.5); expect(pad().state).toBe("recording")
    await bis(1); stopPadRecording(); await bis(4.5)
    expect([muster_(), schlaege(80), toene("x")]).toEqual([[1, [[0, 480, 80]]], [-0.05, 2, 4], []])
  })
  it("mit Vorzähler: Die Aufnahme beginnt nach ihm; Stopp währenddessen lässt nichts zurück", async () => {
    await oeffne(lied()); setClick({ on: true, gainDb: 0, countInBars: 1 }); recordPad("t", "C"); await warten(); start = h.ctx.currentTime + 2.1
    await ton(90, -1, -0.8); expect([usePlayer.getState().state, pad().state]).toEqual(["counting", "waiting"])
    await ton(80, -0.05, 0.5); await bis(1); recordPad("t", "C"); await bis(4.3)
    expect([muster_(), schlaege(80)]).toEqual([[1, [[0, 480, 80]]], [-0.05, 2, 4]])
    stop(); recordPad("t", "B"); recordPad("x", "C"); await warten(); await lauf(0.5); stop()
    expect([pad().state, usePlayer.getState().state, schritte()]).toEqual(["off", "stopped", ["launch_record"]])
  })
  it.each([1, 2, 3, 4, 5])("ungleichmäßiger Zeitgeber (%s): Beginn, Ende und Wiederholung bleiben auf dem Taktstrich", async (nr) => {
    const zufall = seededRandom(nr); schritt = () => 0.011 + zufall() * 0.05
    try {
      await oeffne(lied()); recordPad("t", "C"); await warten(); start = h.ctx.currentTime + 0.1
      await ton(80, 0.5, 1); recordPad("t", "C"); await bis(6.2)
      expect([muster_(), schlaege(80)]).toEqual([[1, [[480, 480, 80]]], [0.5, 2.5, 4.5]])
    } finally { schritt = () => 0.025 }
  })
  it("Eins kurz vor dem Anfang und kurz vor dem Ende: beide auf Schritt 1, der neue Ton nicht doppelt", async () => {
    await laufend(); await ton(80, 1.95, 2.25); await bis(3); recordPad("t", "C")
    await bis(3.95); an(80); an(82); await bis(4.25); aus(80); aus(82); await bis(8.4)
    expect(muster_()).toEqual([1, [[0, 240, 80], [0, expect.any(Number), 82]]])
    // 80 liegt schon auf Schritt 1 und klingt dort von selbst, 82 kam erst jetzt dazu.
    expect([schlaege(80).sort(), schlaege(82)]).toEqual([[1.95, 3.95, 4, 6, 8], [3.95, 6, 8]])
  })
  it.each([[50, 0], [0, 100], [50, -60], [-40, 0]])("Verzögerung %s ms und Zeitversatz der Spur %s ms sind ausgeglichen, auch für den letzten Ton", async (delayMs, delay_ms) => {
    setRecordOptions({ delayMs }); const spaet = (delayMs + delay_ms) / 1000
    await laufend(lied([spur("t", { delay_ms }), spur("x")]))
    await ton(80, 2 + spaet, 2.5 + spaet); await bis(3); recordPad("t", "C"); await ton(82, 3.75 + spaet, 3.8 + spaet); await bis(8.6)
    expect(muster_()).toEqual([1, [[0, 480, 80], [1680, 48, 82]]])
    expect(schlaege(80).slice(1)).toEqual([4, 6, 8].map((s) => Math.round((s + delay_ms / 1000) * 1000) / 1000))
  })
  it("ans Raster gerückt, Transponieren zählt einmal", async () => {
    setRecordOptions({ quantize: { step: 480 } })
    await laufend(lied([spur("t", { transpose: 12 }), spur("x")])); await ton(80, 2.55, 2.9); await bis(3); recordPad("t", "C"); await bis(5)
    expect([muster_()![1], schlaege(92)]).toEqual([[[480, expect.any(Number), 80]], [2.55, 4.5]])
  })
  it("ohne Töne kein Pattern, auch nicht nach Reglern; die Spur schweigt danach", async () => {
    await laufend(); const { song } = st(); await bis(3); playIn("t", { type: "cc", controller: 1, value: 50, time: heardAt() }); recordPad("t", "C"); await bis(7)
    expect([st().song === song, schritte(), pad().state, toene(), useLive.getState().tracks.t.now]).toEqual([true, [], "off", [], "stop"])
    startPad("t", "A"); await bis(9.1); expect(schlaege(50)).toEqual([8])
  })
  it.each([[4.6, 1], [5.4, 2], [2.4, 1]])("Stopp der Wiedergabe %s s nach dem Start: ganze Takte (%s), nichts geht verloren", async (ende, takte) => {
    await laufend(); await ton(80, 2.1, 2.3); await bis(ende); stop()
    expect([muster_()?.[0], schritte(), pad().state, usePlayer.getState().state, useLive.getState().tracks]).toEqual([takte, ["launch_record"], "off", "stopped", {}])
  })
  it("Stopp kurz nach dem letzten Ton: Sein Takt bleibt ganz; Stopp vor dem Beginn nimmt nichts auf", async () => {
    await laufend(); await ton(80, 2.1, 2.3); await ton(82, 4.2, 4.4); stop()
    expect(muster_()).toEqual([2, [[96, 192, 80], [2112, 192, 82]]])
    await oeffne(lied(undefined, { id: "s2" })); await laufend(lied(undefined, { id: "s3" })); await ton(80, 1, 1.2); stop()
    expect([muster_(), schritte(), pad().state]).toEqual([undefined, [], "off"])
  })
  it("Abbrechen verwirft; vor dem Beginn hält ein zweiter Druck auch den eigenen Start an", async () => {
    await laufend(); await ton(80, 2.5, 3); cancelPadRecording(); await bis(5)
    expect([muster_(), schritte(), pad().state, usePlayer.getState().state]).toEqual([undefined, [], "off", "playing"])
    stop(); recordPad("t", "C"); recordPad("t", "C"); await warten()
    expect([pad().state, usePlayer.getState().state, usePlayer.getState().loading]).toEqual(["off", "stopped", false])
  })
  it("belegter Platz, eingefrorene Spur und zweite Aufnahme werden abgelehnt, in beide Richtungen", async () => {
    await oeffne(lied([spur("t"), spur("x", { frozen: true }), spur("y")]))
    recordPad("t", "A"); recordPad("fehlt", "C"); expect([pad().state, h.resumed]).toEqual(["off", 0])
    recordPad("x", "C"); expect(useEditNotice.getState().hint).toBe("frozen")
    await los(() => recordPad("t", "C")); recordPad("y", "C"); startPad("t", "A"); await startRecording("y")
    expect([pad().trackId, useRecorder.getState().state, useEditNotice.getState().hint]).toEqual(["t", "off", "live_record"])
    await ton(80, 0.5, 1); cancelPadRecording(); await startRecording("t"); recordPad("y", "C")
    expect([pad().state, useRecorder.getState().state]).toEqual(["off", "recording"])
    await ton(81, 1.5, 1.75); stopRecording(); expect(schritte()).toEqual(["record"])
  })
  it("Szene und „alle stoppen“ lassen die Aufnahme laufen", async () => {
    await laufend(); await ton(80, 2.5, 3); startScene("B"); stopAllPads(); stopPad("t"); await bis(4.5); recordPad("t", "C"); await bis(6.7)
    expect([muster_()?.[0], schlaege(80), schlaege(60)]).toEqual([2, [2.5, 6.5], []])
  })
  it("Loop: Die Durchläufe kommen hintereinander ins Pattern, danach spielt der Platz ab dem Sprung", async () => {
    await oeffne(lied()); setLoop({ from: 0, to: 2 * BAR }); await los(() => startPad("x", "A")); await bis(0.5); recordPad("t", "C")
    await ton(80, 2.5, 3); await ton(82, 4.5, 5); await ton(84, 7, 7.25); recordPad("t", "C"); await bis(8.7)
    expect(muster_()).toEqual([3, [[480, 480, 80], [2400, 480, 82], [4800, 240, 84]]])
    expect(schlaege(80)).toEqual([2.5, 8.5])
  })
  it("Taktwechsel: so lang wie die aufgenommenen Takte; neues Tempo im Lauf verschiebt nichts", async () => {
    await laufend(lied(undefined, { signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 2 * BAR, num: 3, den: 4 }] }))
    await ton(80, 2.5, 3); await ton(82, 4.5, 5); recordPad("t", "C"); await bis(6)
    expect(muster_()).toEqual([1.75, [[480, 480, 80], [2400, 480, 82]]])
    await laufend(lied(undefined, { id: "s2" })); await bis(1); st().change("tempo", (s) => ({ ...s, tempo_map: [{ tick: 0, bpm: 60 }] }))
    // Ab 1 s halbes Tempo: Das Taktende liegt gut 3 s nach dem Start
    await bis(6); an(80); await bis(6.5); aus(80); recordPad("t", "C"); await bis(12)
    expect([muster_()?.[0], (muster_()![1] as number[][]).length, pad().state]).toEqual([1, 1, "off"])
  })
  it("Sprung im Song beendet sie: Aufgenommen ist, was davor lag, und der Platz spielt weiter", async () => {
    await laufend(); await ton(80, 2.5, 3); await bis(4.1); seek(6 * BAR); await lauf(4)
    expect([muster_(), pad().state, useLive.getState().tracks.t.now]).toEqual([[1, [[480, 480, 80]]], "off", "C"])
    expect(schlaege(80).length).toBeGreaterThan(1)
  })
  it("Songwechsel: Das Gespielte kommt noch in den alten Song; Spur gelöscht: vorbei", async () => {
    await laufend(); await ton(80, 2.5, 3); const alt = st().adopt("p1", lied(undefined, { id: "s2" }))
    expect([muster_()?.[0], pad().state]).toEqual([1, "off"]); await alt
    await laufend(lied(undefined, { id: "s3" })); await bis(2.5)
    st().change("weg", (s) => ({ ...s, tracks: s.tracks.slice(1) })); expect([pad().state, usePlayer.getState().error]).toEqual(["off", null])
  })
  it("sind inzwischen alle Plätze belegt, sagt es ein Hinweis; „Gespieltes übernehmen“ wartet, bis die Aufnahme vorbei ist", async () => {
    await laufend(); await ton(80, 2.5, 3); const { song } = st(); captureLast("t"); expect(st().song).toBe(song)
    st().change("voll", (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === "t" ? { ...t, slots: Object.fromEntries([..."ABCDEFGH"].map((x) => [x, "a"])) } : t)) as Song["tracks"] }))
    recordPad("t", "C"); await bis(5)
    expect([pad().state, useEditNotice.getState().hint, schritte()]).toEqual(["off", "pads_full", ["voll"]])
    captureLast("t"); expect(schritte()).toEqual(["voll", "record_last"])
  })
  it("passt es nicht in den Song, steht die Meldung da und die Spur schweigt", async () => {
    await laufend(); await ton(80, 2.5, 3)
    useStudio.setState({ song: { ...st().song!, patterns: { ...st().song!.patterns, p: { ...muster(30, 8 * BAR), notes: Array.from({ length: 100_000 }, (): Note => [0, 1, 30, 1]) } } } })
    recordPad("t", "C"); await bis(5)
    expect([schritte(), pad().state, useEditNotice.getState().error === null, schlaege(80)]).toEqual([[], "off", false, [2.5]])
  }, 30_000)
  it("40 zufällige Aufnahmen: ganze Takte, jeder Ton an seiner Stelle, danach lückenlos in Schleife", async () => {
    for (let nr = 1; nr <= 40; nr++) {
      const zufall = seededRandom(nr), bpm = 70 + zufall() * 110, num = 3 + Math.floor(zufall() * 3), takt = (num * 60) / bpm
      await oeffne(lied(undefined, { id: `z${nr}`, tempo_map: [{ tick: 0, bpm }], signature_map: [{ tick: 0, num, den: 4 }] }))
      if (zufall() < 0.4) setLoop({ from: 0, to: num * 480 * (1 + Math.floor(zufall() * 4)) }); else setLoop(null)
      h.notes.length = 0; await los(() => startPad("x", "A")); await bis(zufall() * takt * 3); recordPad("t", "C")
      while (pad().state === "waiting") await lauf(0.025)
      const beginn = Math.round((h.ctx.currentTime - start) / takt) * takt, gespielt: number[] = []
      for (let i = 0; i < 5; i++) { await lauf(0.15 + zufall() * takt * 0.6); gespielt.push(heardAt() - start - beginn); an(80 + i); await lauf(0.05); aus(80 + i) }
      recordPad("t", "C"); while (pad().state === "ending") await lauf(0.025)
      const [takte, noten] = muster_() as [number, number[][]], lang = Math.round((takte * BAR) / (num * 480))
      expect([(takte * BAR) % (num * 480), noten.length], `Aufnahme ${nr}`).toEqual([0, 5])
      await lauf(takt * (lang * 2 + 1))
      for (const [i, zeit] of gespielt.entries()) {
        // Kurz vor dem Ende angeschlagen: Schritt 1 des nächsten Durchlaufs
        const note = noten.find((n) => n[2] === 80 + i)![0], loop = usePlayer.getState().loop
        let stelle = lang * takt - zeit <= 0.1 && note === 0 ? 0 : zeit
        // Kurz vor dem Loop-Sprung angeschlagen und darüber gehalten: die Eins danach, wie bei der Aufnahme im Song
        const sprung = loop ? ((loop.to * 60) / bpm / 480) : 0, rest = loop ? sprung - ((beginn + zeit) % sprung) : Infinity
        if (rest <= 0.05 && stelle > 0) stelle += rest
        expect(Math.abs(note - (stelle * bpm * 480) / 60), `Aufnahme ${nr}, Ton ${i}`).toBeLessThan(1)
        if (usePlayer.getState().loop) continue
        const wieder = schlaege(80 + i).slice(1)
        expect(wieder.length).toBeGreaterThanOrEqual(2)
        wieder.forEach((s, k) => expect(Math.abs(s - beginn - stelle - (k + 1) * lang * takt), `Aufnahme ${nr}, Ton ${i}, Durchlauf ${k + 1}`).toBeLessThan(0.003))
      }
    }
  }, 60_000)
  it("der Mitschnitt läuft weiter und enthält den neuen Platz ab seinem ersten Takt", async () => {
    await oeffne(lied()); startCapture(); await los(() => startPad("x", "A")); await bis(0.5); recordPad("t", "C")
    await ton(80, 2.5, 3); recordPad("t", "C"); await bis(8.1)
    expect(useCapture.getState().running).toBe(true); stop()
    expect([schritte(), bloecke(), bloecke("x")]).toEqual([["launch_record", "launch_capture"], ["p1 2+2", "p 4+4@4"].sort(), ["a 0+4", "p 4+4@4"]])
  })
})
