// Audio-Loops auf Launchpad-Plätzen mit echtem Transport und Spieler. Nachgebildet sind Motor, Uhr und die Bausteine des Browsers.
import { beforeEach, describe, expect, it, vi } from "vitest"

interface Voice { file: string; start: number; offset: number; rate: number; stop: number; gain: number; soft: boolean; ended?: () => void }
const h = vi.hoisted(() => ({
  ticks: new Set<() => void>(), ctx: { currentTime: 0 }, notes: [] as [string, number, number, boolean][], events: [] as [string, unknown[], number][],
  mute: {} as Record<string, boolean>, size: 0, songs: 0, scheitert: false, resumed: 0, saved: [] as unknown[], voices: [] as Voice[], dauer: {} as Record<string, number>, sitzung: 0,
}))
vi.mock("../api", () => ({ tonstudioApi: { saveSong: async (_p: string, s: { version: number }) => { h.saved.push(s); return { ...s, version: s.version + 1 } } } }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))
vi.mock("./samples", async () => {
  const { SampleStore } = await import("../engine/samples")
  const neu = () => new SampleStore(async (source) => source as unknown as ArrayBuffer, async (data) => {
    const file = data as unknown as string
    if (h.dauer[file] === undefined) throw new Error("fehlt")
    return { file, duration: h.dauer[file], length: 1, numberOfChannels: 1 } as unknown as AudioBuffer
  })
  // Jeder Test hat eigene Dateien: Der Speicher gehört zur Sitzung.
  let store = neu(), sitzung = 0
  return { samplesFor: () => { if (sitzung !== h.sitzung) { store = neu(); sitzung = h.sitzung } return store } }
})
vi.mock("../engine/ticker", () => ({
  workerTicker: () => {
    let mine: (() => void) | null = null
    const stop = () => { if (mine) h.ticks.delete(mine); mine = null }
    return { start: (t: () => void) => { stop(); mine = t; h.ticks.add(t) }, stop, dispose: stop }
  },
}))
vi.mock("../engine/click", () => ({ Click: class { map = []; settings = { on: false, gainDb: 0, countInBars: 0 }; plan() {} set() {} stop() {} begin() {} countIn() {} dispose() {} } }))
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
      tempo() {}, panic() {}, bus: () => new Bauteil(), busLevel: () => 0, level: () => 0, input: () => null, dispose: async () => undefined,
      noteOn: (id: string, pitch: number, _v: number, time: number) => h.notes.push([id, pitch, time, true]),
      noteOff: (id: string, pitch: number, time: number) => h.notes.push([id, pitch, time, false]),
    }
  },
}))

import type { AudioLoop, AudioTrack, MidiEvent, MidiTrack, Note, Pattern, Song } from "../types"
import { seededRandom } from "../core/random"
import { startCapture, stopCapture } from "./launchCapture"
import { setOnlyPads, startPad, startScene, stopAllPads, stopPad } from "./launchpad"
import { lockLive, useLive } from "./live"
import { close, playedPosition, seek, setLoop, stop, usePlayer } from "./player"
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
const lauf = (s: number) => {
  const bis = h.ctx.currentTime + s
  while (h.ctx.currentTime < bis - 1e-9) {
    h.ctx.currentTime += 0.025
    for (const t of [...h.ticks]) t()
    for (const v of h.voices) if (v.stop <= h.ctx.currentTime) { v.ended?.(); v.ended = undefined }
  }
}
const warten = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
let start = 0
/** „Viertel:Ton“ je Anschlag, ein Viertel dauert 0,5 s */
const toene = (id = "t") => h.notes.filter((n) => n[0] === id && n[3]).map((n) => `${Math.round((n[2] - start) * 2000) / 1000}:${n[1]}`)
async function los(tat: () => void) { tat(); await warten(); start = h.ctx.currentTime + 0.1; lauf(0.1) }
/** Öffnet einen Song, ohne den vorigen zu speichern */
async function oeffne(song: Song) { useStudio.setState({ song: null, status: "saved", past: [], future: [] }); await st().adopt("p1", song) }

class Param { value = 0; ramps = 0; constructor(v = 0) { this.value = v } setValueAtTime() {} cancelScheduledValues() {} linearRampToValueAtTime(v: number) { this.ramps = Math.max(this.ramps, v) } }
class Bauteil {
  gain: Param; pan = new Param(); next?: Bauteil
  constructor(_ctx?: unknown, o?: { gain?: number }) { this.gain = new Param(o?.gain ?? 1) }
  connect(next: Bauteil) { this.next = next; return next }
  disconnect() {}
  getFloatTimeDomainData() {}
}
class Quelle extends Bauteil {
  voice?: Voice; onended?: () => void
  private readonly o: { buffer: { file: string }; playbackRate: number }
  constructor(ctx: unknown, o: { buffer: { file: string }; playbackRate: number }) { super(ctx); this.o = o }
  start(start: number, offset: number) {
    const { gain } = this.next!
    h.voices.push(this.voice = { file: this.o.buffer.file, start, offset, rate: this.o.playbackRate, stop: Infinity, gain: Math.max(gain.value, gain.ramps), soft: gain.value === 0, ended: () => this.onended?.() })
  }
  stop(at = -Infinity) { this.voice!.stop = at }
}
/** Blende am Ende einer Stimme */
const FADE = 0.003
/** Was zu dieser Zeit (Sekunden ab Start) klingt: „Datei Stelle“, die Ausblenden zählen nicht mit */
const klingt = (s: number) => h.voices.filter((v) => v.start <= start + s + 1e-9 && v.stop - FADE > start + s + 1e-9).map((v) => [v.file, Math.round((v.offset + (start + s - v.start) * v.rate) * 1e4) / 1e4] as const)
/** Prüft lückenlos: Zu jeder Zeit klingt genau das Erwartete, nie zwei Stimmen, nie eine Lücke. */
function pruefe(von: number, bis: number, soll: (s: number) => [string, number] | null) {
  for (let s = von + 0.0071; s < bis; s += 0.0137) {
    const ist = klingt(s), wie = soll(s + 1e-6)
    if (ist.length !== (wie ? 1 : 0) || (wie && (ist[0][0] !== wie[0] || Math.abs(ist[0][1] - wie[1]) > 2e-3))) throw new Error(`${s.toFixed(4)} s: ${JSON.stringify(ist)} statt ${JSON.stringify(wie)}`)
  }
}
const einsaetze = () => h.voices.filter((v) => v.stop > v.start).map((v) => Math.round((v.start - start) * 1e4) / 1e4)
const loop = (source_rel: string, bars: number, more: Partial<AudioLoop> = {}): AudioLoop => ({ source_rel, start_s: 0, end_s: null, bars, gain_db: 0, ...more })
const tonspur = (id = "au", more: Partial<AudioTrack> = {}) => ({ id, kind: "audio", gain_db: 0, pan: 0, mute: false, solo: false, clips: [{ id: "c", source_rel: "clip", t_start: 0, src_start: 0, src_end: 60, gain_db: 0, fade_in: 0, fade_out: 0 }],
  slots: { A: loop("a", 1), B: loop("b", 2) }, ...more }) as unknown as MidiTrack
const mit = (slots: AudioTrack["slots"], more: Partial<Song> = {}) => lied([spur("t"), tonspur("au", { slots })], more)


beforeEach(async () => {
  for (const name of ["GainNode", "StereoPannerNode", "ChannelSplitterNode", "AnalyserNode"]) vi.stubGlobal(name, Bauteil)
  vi.stubGlobal("AudioBufferSourceNode", Quelle)
  h.dauer = { a: 2, b: 4, clip: 60 }; h.voices.length = 0; h.sitzung++
  vi.stubGlobal("AudioContext", class { get currentTime() { return h.ctx.currentTime } destination = {}; async resume() { h.resumed++ } async close() {} })
  stop(); stopCapture(); lockLive(null); setOnlyPads(true)
  await st().close()
  useStudio.setState({ song: null, status: "saved", past: [], future: [] })
  close(); setLoop(null)
  Object.assign(h, { mute: {}, size: 0, songs: 0, scheitert: false, resumed: 0, saved: [] })
  h.ticks.clear(); h.notes.length = 0; h.events.length = 0; h.ctx.currentTime = 0
})

describe("Audio-Loops auf Pads (T13)", () => {
  it("aus dem Stillstand sofort, Umschalten am nächsten Taktende, Stopp macht still; die MIDI-Spur läuft im selben Takt", async () => {
    await oeffne(lied([spur("t"), tonspur()])); const { song } = st()
    await los(() => startScene("A")); lauf(2.9); startPad("au", "B")
    expect(useLive.getState().tracks.au).toEqual({ now: "A", next: "B" })
    lauf(6); stopPad("au"); lauf(4)
    pruefe(0, 4, (s) => ["a", s % 2]); pruefe(4, 10, (s) => ["b", (s - 4) % 4]); pruefe(10, 12, () => null)
    expect(einsaetze()).toEqual([0, 2, 4, 8])
    expect(toene().slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((i) => `${i}:${50 + (i % 4)}`))
    expect([st().song === song, st().past.length, usePlayer.getState().state]).toEqual([true, 0, "playing"])
    stop(); h.voices.length = 0; seek(0); expect(useLive.getState().tracks).toEqual({})
  })
  it("„Nur Pads“ an: Die Clips schweigen, bis ein Pad der Spur startet; aus: Der Song läuft weiter und kommt am Taktende zurück", async () => {
    await oeffne(lied([spur("t"), tonspur()])); await los(() => startPad("t", "A")); lauf(2.5); startPad("au", "A"); lauf(2)
    pruefe(0, 4, () => null); pruefe(4, 4.5, (s) => ["a", s % 2])
    stopPad("au"); lauf(2); setOnlyPads(false); lauf(3); pruefe(6, 9, () => null)
    stop(); lauf(1); h.voices.length = 0; seek(0); await los(() => startPad("t", "A")); lauf(1); startPad("au", "A"); lauf(3)
    pruefe(0, 2, (s) => ["clip", s]); pruefe(2, 4, (s) => ["a", s % 2])
  })
  it("leerer Platz in einer Szene schweigt, eine Audiospur ohne Plätze bleibt wie bisher", async () => {
    await oeffne(lied([spur("t"), tonspur(), tonspur("ohne", { slots: undefined, clips: [] })])); await los(() => startScene("A")); lauf(1)
    startPad("ohne", "A"); startPad("au", "H"); startScene("C"); lauf(3)
    pruefe(0, 2, (s) => ["a", s]); pruefe(2, 4, () => null)
    expect([h.mute.ohne, useLive.getState().tracks.ohne]).toEqual([undefined, { now: "stop", next: undefined }])
  })
  it("10 Minuten: keine Lücke, keine doppelte Stimme, jeder Durchlauf setzt genau einmal ein", async () => {
    await oeffne(mit({ A: loop("a", 1), B: loop("b", 2) })); await los(() => startPad("au", "B")); lauf(600)
    pruefe(0, 600, (s) => ["b", s % 4])
    expect(einsaetze()).toEqual(Array.from({ length: 151 }, (_, i) => i * 4).filter((s) => s <= 600.1))
  }, 60_000)
  it("ein Loop von über zwei Minuten läuft beim Weiterschreiben ohne neuen Einsatz durch", async () => {
    h.dauer.lang = 160; await oeffne(mit({ A: loop("lang", 80) })); await los(() => startPad("au", "A")); lauf(330)
    pruefe(0, 330, (s) => ["lang", s % 160]); expect(einsaetze()).toEqual([0, 160, 320])
  }, 30_000)
  it.each([[1.8, 1.8 / 2], [2.4, 2.4 / 2], [2.5, 1.25], [1.5, 0.75]])("%s s auf einen Takt von 2 s: Geschwindigkeit %s, genau im Takt", async (dauer, rate) => {
    h.dauer.a = dauer; await oeffne(mit({ A: loop("a", 1) })); await los(() => startPad("au", "A")); lauf(7)
    pruefe(0, 7, (s) => ["a", (s % 2) * rate]); expect(h.voices.every((v) => Math.abs(v.rate - rate) < 1e-9)).toBe(true)
  })
  it.each([[2.6], [5], [1.4], [0.5]])("%s s auf einen Takt von 2 s: zu weit weg, also geschnitten oder still aufgefüllt", async (dauer) => {
    h.dauer.a = dauer; await oeffne(mit({ A: loop("a", 1) })); await los(() => startPad("au", "A")); lauf(7)
    pruefe(0, 7, (s) => (s % 2 < dauer ? ["a", s % 2] : null)); expect(h.voices.every((v) => v.rate === 1)).toBe(true)
  })
  it("Ausschnitt und Lautstärke des Loops; das Ende hinter der Datei zählt nur bis zu ihrem Schluss", async () => {
    h.dauer.lang = 9; await oeffne(mit({ A: loop("lang", 1, { start_s: 3, end_s: 5, gain_db: -20 }), B: loop("lang", 1, { start_s: 7, end_s: 99 }) }))
    await los(() => startPad("au", "A")); lauf(1); startPad("au", "B"); lauf(4)
    pruefe(0, 2, (s) => ["lang", 3 + s]); pruefe(2, 5, (s) => ["lang", 7 + (s % 2)])
    expect([h.voices[0].gain, h.voices[1].gain]).toEqual([0.1, 1])
  })
  it("Taktwechsel im Song: Der Durchlauf endet mit seinen Takten", async () => {
    h.dauer.b = 3.5; await oeffne(mit({ B: loop("b", 2) }, { signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: BAR, num: 3, den: 4 }] }))
    await los(() => startPad("au", "B")); lauf(9)
    pruefe(0, 3.5, (s) => ["b", s]); pruefe(3.5, 6.5, (s) => ["b", ((s - 3.5) * 3.5) / 3])
  })
  it("Tempowechsel mitten im Durchlauf: Der Loop geht mit, die Eins bleibt auf dem Takt", async () => {
    // Halber Takt bei 120, dann 100 BPM: 1 s + 1,2 s, danach 2,4 s je Takt
    await oeffne(mit({ A: loop("a", 1) }, { tempo_map: [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 100 }] })); await los(() => startPad("au", "A")); lauf(7)
    const [erste, danach] = [2 / 2.2, 2 / 2.4]
    expect(erste).toBeGreaterThan(danach)
    pruefe(0, 1, (s) => ["a", s]); pruefe(1, 2.2, (s) => ["a", 1 + (s - 1) / 1.2]); pruefe(2.2, 7, (s) => ["a", ((s - 2.2) % 2.4) * danach])
  })
  it("neues Tempo im Lauf und Rampe: Jeder Durchlauf füllt seine Takte", async () => {
    await oeffne(mit({ A: loop("a", 1) })); await los(() => startPad("au", "A")); lauf(3)
    st().change("tempo", (s) => ({ ...s, tempo_map: [{ tick: 0, bpm: 110 }, { tick: 4 * BAR, bpm: 110, ramp: true }, { tick: 12 * BAR, bpm: 130 }] })); lauf(0.3)
    for (let i = 0; i < 600; i++) {
      lauf(0.025); const [stimme, zweite] = h.voices.filter((v) => v.start <= h.ctx.currentTime && v.stop - FADE > h.ctx.currentTime)
      const stelle = ((playedPosition() % BAR) / BAR) * 2, ist = stimme.offset + (h.ctx.currentTime - stimme.start) * stimme.rate
      expect([zweite, Math.min(Math.abs(ist - stelle), 2 - Math.abs(ist - stelle)) < 0.004], `Stelle ${stelle}, Datei ${ist}`).toEqual([undefined, true])
    }
  })
  it.each([[2 * BAR, 4], [1.5 * BAR, 3]])("Loop im Song bis Tick %s: Das Pad beginnt nach jedem Sprung von vorn, Umschalten bleibt sauber", async (to, lang) => {
    // Umgeschaltet wird kurz vor dem Sprung vorbereitet: Dabei darf das Laufende nicht aussetzen.
    await oeffne(mit({ A: loop("a", 1), B: loop("b", 2) })); setLoop({ from: 0, to }); await los(() => startPad("au", "A")); lauf(lang * 5 - 0.8)
    startPad("au", "B"); lauf(lang * 3)
    pruefe(0, lang * 5, (s) => ["a", (s % lang) % 2]); pruefe(lang * 5, lang * 8 - 1, (s) => ["b", s % lang])
  })
  it("Springen, Lautstärke im Lauf und Stopp der Wiedergabe", async () => {
    await oeffne(mit({ A: loop("a", 1) })); await los(() => startPad("au", "A")); lauf(1)
    st().change("gain", (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === "au" ? { ...t, gain_db: -3 } : t)) })); lauf(2); expect(einsaetze()).toEqual([0, 2])
    h.voices.length = 0; seek(20 * BAR + 480); start = h.ctx.currentTime + 0.1; lauf(3)
    start = h.voices.find((v) => v.stop > v.start)!.start; pruefe(0, 2.5, (s) => ["a", (s + 0.5) % 2])
    stop(); expect(h.voices.every((v) => v.stop <= h.ctx.currentTime + 2 * FADE + 1e-9)).toBe(true)
  })
  it("Loop im Lauf geändert, geleert und eine fehlende Datei: kein Absturz, der Rest spielt", async () => {
    await oeffne(mit({ A: loop("a", 1), B: loop("fehlt", 1) })); await los(() => startScene("A")); lauf(1)
    st().change("x", (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === "au" ? { ...t, slots: { A: loop("a", 1, { gain_db: -20 }), B: loop("fehlt", 1) } } : t)) as Song["tracks"] })); lauf(2)
    pruefe(0, 3, (s) => ["a", s % 2]); expect(h.voices.at(-1)!.gain).toBe(0.1)
    startPad("au", "B"); lauf(2); pruefe(4, 5, () => null)
    startPad("au", "A"); lauf(2); st().change("y", (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === "au" ? { ...t, slots: undefined } : t)) as Song["tracks"] })); lauf(1)
    expect([useLive.getState().tracks.au.now, klingt(h.ctx.currentTime - start).some(([file]) => file === "a"), usePlayer.getState().state]).toEqual(["stop", false, "playing"])
  })
  it("Mitschnitt: Die MIDI-Spur kommt in den Song, die Audiospur bleibt dasselbe Objekt", async () => {
    await oeffne(lied([spur("t"), tonspur()])); const au = st().song!.tracks[1]
    startCapture(); await los(() => startScene("A")); lauf(4.2); stop()
    expect([st().past.map((x) => x.label), st().song!.tracks[1] === au, (st().song!.tracks[0] as MidiTrack).parts.some((p) => p.pattern_id === "a")]).toEqual([["launch_capture"], true, true])
  })
  it("30 zufällige Auftritte: Es klingt immer genau das, was die Anzeige sagt", async () => {
    for (let nr = 1; nr <= 30; nr++) {
      const zufall = seededRandom(nr); h.dauer.b = 3.4 + zufall()
      await oeffne(mit({ A: loop("a", 1), B: loop("b", 2) }, { id: `z${nr}` })); setLoop(zufall() < 0.4 ? { from: 0, to: BAR * (1 + Math.floor(zufall() * 4)) } : null)
      h.voices.length = 0; await los(() => startPad("au", "A"))
      for (let i = 0; i < 8; i++) {
        lauf(0.2 + zufall() * 4); const wahl = zufall()
        if (wahl < 0.4) startPad("au", "A"); else if (wahl < 0.8) startPad("au", "B"); else if (wahl < 0.9) stopPad("au"); else stopAllPads()
        for (let k = 0; k < 40; k++) {
          lauf(0.025); const jetzt = useLive.getState().tracks.au?.now, imTakt = playedPosition() % BAR
          // Direkt am Taktstrich kommt die Anzeige einen Schritt später.
          if (imTakt < 60 || imTakt > BAR - 60) continue
          expect(klingt(h.ctx.currentTime - start).map(([file]) => file.toUpperCase()), `Auftritt ${nr}, Druck ${i}, Tick ${playedPosition()}`).toEqual(jetzt === "stop" ? [] : [jetzt])
        }
      }
      stop()
    }
  }, 60_000)
})
