// Ablauf der einfachen Ansicht mit nachgebildetem Server: nichts geht ungefragt verloren, nichts spielt nach dem Verlassen, und eine
// bestellte KI-Aufnahme bleibt neben dem Song.
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ProduceJob, Song, SongDraft } from "../types"

const server = vi.hoisted(() => ({ jobs: [] as unknown[], gate: Promise.resolve(), n: 0 }))
const play = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock("../api", () => ({ tonstudioApi: {
  importSong: async (_: string, draft: SongDraft) => { await server.gate; return { ...draft, format: "hydrahive.song", format_version: 2, id: `s${++server.n}`, version: 1, created_at: "", updated_at: "" } },
  saveSong: async (_: string, song: Song) => structuredClone({ ...song, version: song.version + 1, updated_at: "neu" }),
  models: async () => [{ id: "m", audio_ref: true }], produceJobs: async () => server.jobs, produceTemplate: async () => ({ source_rel: "vorlage.mp3" }),
  produce: async (_: string, order: object) => { const job = { ...order, state: "running", result: null }; server.jobs = [job]; return job },
} }))
vi.mock("../studio/player", async (real) => ({ ...await real<object>(), play, sampleRate: () => 48_000, bankLoader: () => null }))
vi.mock("../studio/samples", async (real) => ({ ...await real<object>(), samplesFor: () => ({ fork: () => null }) }))
vi.mock("../engine/offline", async (real) => ({ ...await real<object>(), renderOffline: async () => null }))
vi.mock("../engine/wav", async (real) => ({ ...await real<object>(), isSilent: () => false, toWav: () => new ArrayBuffer(8), wavScale: () => 1 }))
vi.mock("../studio/lyrics/lyricsStore", async (real) => ({ ...await real<object>(), readyToSing: async () => true, sungVersion: () => null }))
vi.mock("../studio/produce/loadSound", () => ({ loadSound: async () => ({ duration: 9, getChannelData: () => new Float32Array(8) }) }))
vi.mock("../studio/produce/takeOffset", () => ({ lateOf: () => 0 }))

const { chooseStyle, closeSong, enterEasy, isUntouched, useEasy } = await import("./easyStore")
const { setTempo } = await import("../edit/tempo")
const { useStudio } = await import("../studio/store")
const { openProduce, order, setPlacing, useProduce } = await import("../studio/produce/produceStore")
const song = () => useStudio.getState().song!
const rock = () => chooseStyle("p", "rock", (x) => x, (x) => x)

beforeEach(() => { vi.useFakeTimers(); play.mockClear(); server.jobs = []; server.gate = Promise.resolve(); setPlacing(true) })
afterEach(async () => { await useStudio.getState().close(); vi.useRealTimers() })

it("ein Song gilt nach dem Speichern noch als unberührt, nach jeder Änderung außer am Titel nicht mehr", async () => {
  enterEasy()
  await rock()
  expect([isUntouched(song()), play.mock.calls.length]).toEqual([true, 1])
  useStudio.getState().change("title", (s) => ({ ...s, title: "Neu" }))
  await useStudio.getState().flush()
  expect([song().version, isUntouched(song())]).toEqual([2, true])
  for (const edit of [(s: Song) => setTempo(s, 0, 140), (s: Song) => ({ ...s, master: { ...s.master, gain_db: -3 } }), (s: Song) => ({ ...s, chords: [] })]) {
    useStudio.getState().change("tempo", edit)
    expect(isUntouched(song())).toBe(false)
    useStudio.getState().undo()
    expect(isUntouched(song())).toBe(true)
  }
})

it("wer beim Anlegen weggeht, hört nichts mehr, und das Nächste wartet, statt einen Fehler zu melden", async () => {
  let open = () => {}
  server.gate = new Promise((done) => { open = () => done() })
  const leave = enterEasy(), made = rock()
  await vi.advanceTimersByTimeAsync(50)
  leave()
  enterEasy()
  const closed = closeSong()
  open()
  await made
  expect([await closed, useEasy.getState().error, useStudio.getState().song, play.mock.calls.length]).toEqual([true, null, null, 0])
})

it.each([[true, 0], [false, 1]])("KI-Aufnahme wird erst nach dem Verlassen fertig, neben dem Song: %s", async (beside, takes) => {
  enterEasy()
  await rock()
  await openProduce("p")
  await order("x", "Rock", 1, beside)
  expect(useProduce.getState().jobs).toHaveLength(1)
  server.jobs = [{ ...(server.jobs[0] as ProduceJob), state: "done", result: { source_rel: "fertig.mp3", duration: 9 } }]
  await vi.advanceTimersByTimeAsync(10_000)
  expect(useProduce.getState().jobs[0].state).toBe("done")
  expect(song().tracks.filter((t) => t.kind === "audio" || t.solo)).toHaveLength(takes)
})
