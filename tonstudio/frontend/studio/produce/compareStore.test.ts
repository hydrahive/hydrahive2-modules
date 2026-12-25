// Vergleichen bei gleicher Lautheit: Der Ausgleich wirkt nur auf das Anhören, nie auf Song, Verlauf oder Speichern.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, expect, it, vi } from "vitest"

const ton = vi.hoisted(() => ({ gain: 0, state: "playing", at: 0, seeks: [] as number[], plays: 0, warten: [] as (() => void)[], halten: false }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../player", () => ({
  usePlayer: { getState: () => ({ state: ton.state, loop: null }) }, setListenGain: (db: number) => { ton.gain = db }, sampleRate: () => 48_000, bankLoader: () => null,
  position: () => ton.at, seek: (tick: number) => { ton.seeks.push(tick) }, play: async () => { ton.plays++ }, resend: () => undefined, setOtherMix: () => undefined,
}))
vi.mock("./loadSound", () => ({ loadSound: async (_: string, rel: string) => rel }))
vi.mock("../../engine/compareSounds", () => ({
  compareSounds: async (_a: string, take: string, signal: AbortSignal) => {
    if (ton.halten) await new Promise<void>((ok, no) => { ton.warten.push(ok); signal.addEventListener("abort", () => no(signal.reason)) })
    const wert = { value: 60, chance: 40 }
    return { late: 0, sure: true, tones: wert, rhythm: wert, template: { loudness: -14, truePeakDb: -1 }, take: { loudness: take === "b.mp3" ? -20 : -10, truePeakDb: -0.5 } }
  },
}))

import { addTake } from "../../edit/takes"
import type { ProduceJob, Song } from "../../types"
import { useStudio } from "../store"
import { cancelMeasure, endCompare, evenHint, hear, measure, useCompare, wantEven } from "./compareStore"
import { useProduce } from "./produceStore"

const spur = { id: "m", kind: "midi", name: "m", color: null, mute: false, solo: false, gain_db: 0, pan: 0, transpose: 0, inserts: [], sends: {}, automation: [], instrument: { soundfont: "builtin", drums: false }, parts: [] }
const leer = { id: "s", title: "T", version: 1, key: null, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {},
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, tracks: [spur] } as unknown as Song
const lied = ["a.mp3", "b.mp3"].reduce((s, source_rel) => addTake(s, { name: source_rel, source_rel, duration: 20, at: 10, late: 0 }), leer)
const job = (id: string, more: Partial<ProduceJob> = {}): ProduceJob => ({ job_id: id, model: "m", prompt: "p", template_rel: "v.mp3", song_id: "s", name: id, from_s: 10, state: "done", code: null, message: "", created_at: "",
  result: { source_rel: `${id}.mp3`, duration: 20 }, template_gain_db: 6, ...more })
const [a, b] = [job("a"), job("b")]
const s = () => useStudio.getState()
const fertig = () => vi.waitFor(() => expect(useCompare.getState().measuring).toEqual([]))

beforeEach(async () => {
  Object.assign(ton, { gain: 0, state: "playing", at: 0, seeks: [], plays: 0, warten: [], halten: false })
  useStudio.setState({ status: "saved", song: null, projectId: "" })
  await s().adopt("p1", lied)
  useProduce.setState({ jobs: [a, b] })
  useCompare.setState({ results: {}, measuring: [], failure: null, heard: null, trim: null, wanted: true })
})

it("alle gleich laut, für die Skizze zählt, wie laut sie live ist", async () => {
  hear(a); expect([ton.gain, evenHint(useCompare.getState())]).toEqual([0, "measuring"])
  await fertig()
  // Live hat die Skizze −20 LUFS bei −7 dB Spitze, bis −1 dB Spitze reicht es für −14 LUFS.
  expect([ton.gain, evenHint(useCompare.getState())]).toEqual([-4, "on"])
  hear(a, true); expect(ton.gain).toBe(6)
  hear(b); await fertig(); const laut = ton.gain - 20
  hear(a); expect(ton.gain - 10).toBeCloseTo(laut, 9); hear(a, true); expect(ton.gain - 20).toBeCloseTo(laut, 9)
})
it("Ausgleich an, aus und beendet: Song, Verlauf und Speichern merken nichts", async () => {
  hear(a); await fertig(); const { song, past, future, status } = s()
  wantEven(false); expect([ton.gain, evenHint(useCompare.getState())]).toEqual([0, "off"])
  wantEven(true); expect(ton.gain).toBe(-4)
  endCompare(); expect([ton.gain, evenHint(useCompare.getState())]).toEqual([0, null])
  expect([s().song === song, s().past === past, s().future === future, s().status]).toEqual([true, true, true, status])
})
it("Export und Einfrieren kennen den Pegel nicht", () => {
  const ordner = join(__dirname, "../../engine")
  const mit = readdirSync(ordner).filter((n) => /\.ts$/.test(n) && readFileSync(join(ordner, n), "utf8").includes("listenGain"))
  expect(mit.sort()).toEqual(["engine.ts", "midiTap.ts", "types.ts"])
})
it("endet mit Rückgängig, Solo von Hand und einem anderen Song, ein Reglerzug bleibt hörbar", async () => {
  hear(a, true); await fertig(); expect(ton.gain).toBe(6)
  s().change("gain", (x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === "m" ? { ...t, gain_db: -3 } : t)) })); expect(ton.gain).toBe(6)
  s().change("solo", (x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === "m" ? { ...t, solo: true } : t)) })); expect([ton.gain, useCompare.getState().heard]).toEqual([0, null])
  hear(a); expect(ton.gain).toBe(-4); s().undo(); expect(ton.gain).toBe(0)
  hear(a); expect(ton.gain).toBe(-4); useStudio.setState({ song: { ...lied, id: "t" } }); expect(ton.gain).toBe(0)
})
it("alter Auftrag ohne Angabe: kein Ausgleich, und es steht da", async () => {
  const alt = job("a", { template_gain_db: undefined }); useProduce.setState({ jobs: [alt] })
  hear(alt); measure(alt); await fertig()
  expect([ton.gain, evenHint(useCompare.getState()), useCompare.getState().results.a.tones.value]).toEqual([0, "old", 60])
})
it("abbrechen: kein Ergebnis, kein Fehler, von selbst beginnt es nicht wieder", async () => {
  ton.halten = true; hear(a); await vi.waitFor(() => expect(ton.warten).toHaveLength(1))
  cancelMeasure("a"); expect([useCompare.getState().measuring, evenHint(useCompare.getState())]).toEqual([[], "missing"])
  hear(a, true); hear(a); expect(useCompare.getState()).toMatchObject({ measuring: [], results: {}, failure: null })
  ton.halten = false; measure(a); await fertig(); expect(ton.gain).toBe(-4)
})
it("die Stelle bleibt, nur außerhalb der Fassung geht es an ihren Anfang", () => {
  ton.at = 20_000; hear(a); hear(a, true); hear(b); expect([ton.seeks, ton.plays]).toEqual([[], 0])
  ton.state = "stopped"; hear(a); expect([ton.seeks, ton.plays]).toEqual([[], 1])
  ton.at = 0; hear(b); expect([ton.seeks, ton.plays]).toEqual([[9600], 2])
})
