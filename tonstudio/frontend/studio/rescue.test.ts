// Notfall-Stand: entsteht mit jeder Änderung, verschwindet nach dem Speichern, gehört einem Nutzer, überschreibt nie still.
import { beforeEach, expect, it, vi } from "vitest"

const { get, put, post, auth, lager } = vi.hoisted(() => ({
  get: vi.fn(), put: vi.fn(), post: vi.fn(), auth: { username: "a" as string | null, token: "" },
  lager: { rows: new Map<string, { key: string[]; at: number; body: string }>(), kaputt: false, haengt: false },
}))
vi.mock("@/shared/api-client", () => ({ api: { get, put, post } }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => auth } }))
vi.mock("./rescueDb", () => {
  const id = (k: string[]) => JSON.stringify(k)
  const geht = async () => {
    if (lager.haengt) await new Promise(() => undefined)
    if (lager.kaputt) throw new DOMException("voll", "QuotaExceededError")
  }
  return {
    writeRow: async (row: { key: string[]; at: number; body: string }, alt: string[][]) => {
      await geht()
      lager.rows.set(id(row.key), row)
      for (const k of alt) lager.rows.delete(id(k))
    },
    removeRows: async (keys: string[][]) => { await geht(); for (const k of keys) lager.rows.delete(id(k)) },
    readRows: async (...wo: string[]) => { await geht(); return [...lager.rows.values()].filter((r) => wo.every((x, i) => r.key[i] === x)) },
    removeOlder: async () => { await geht() },
  }
})

import type { Song } from "../types"
import { isSong } from "./songCheck"
import { dropForeignSong, useStudio } from "./store"

const lied = (version = 1, title = "Alt", id = "s1"): Song => ({
  format: "hydrahive.song", format_version: 2, id, version, title, ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [],
  patterns: { p1: { name: "", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [[0, 480, 60, 100]], events: [[0, "cc", 7, 100]] } },
  tracks: [{
    id: "t1", kind: "midi", name: "Bass", role: "bass", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {},
    automation: [], instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, transpose: 0,
    velocity_offset: 0, delay_ms: 0, parts: [{ id: "b1", pattern_id: "p1", tick_start: 0, length: 1920, offset: 0, mute: false }],
  }],
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
})
const s = () => useStudio.getState()
const titel = (title: string) => s().change("title", (x) => ({ ...x, title }))
const fehler = (status: number) => Object.assign(new Error("Fehler"), { status })
const liegt = () => [...lager.rows.values()].map((r) => (JSON.parse(r.body) as Song).title)
/** Stand eines abgestürzten Fensters */
function verwaist(body: string, at = 1000, user = "a", fenster = "tot") {
  const key = [user, "p1", "s1", `${fenster}.1`]
  lager.rows.set(JSON.stringify(key), { key, at, body })
}
const offen = () => s().rescued.map((r) => r.song.title)

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  auth.username = "a"
  Object.assign(lager, { kaputt: false, haengt: false })
  get.mockImplementation(async () => lied())
  put.mockImplementation(async (_: string, { expected_version: _v, ...body }: Song & { expected_version: number }) => ({ ...body, version: body.version + 1 }))
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  lager.rows.clear()
  await vi.advanceTimersByTimeAsync(60_000)
})

it("liegt kurz nach der Änderung im Browser und verschwindet nach dem Speichern", async () => {
  titel("Neu")
  await vi.advanceTimersByTimeAsync(10)
  expect(liegt()).toEqual(["Neu"])
  expect(put).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(2000)
  expect(s().status).toBe("saved")
  expect(liegt()).toEqual([])
})

it("viele Änderungen hintereinander: wenige Schreibvorgänge, der letzte Stand zählt", async () => {
  const setzen = vi.spyOn(lager.rows, "set")
  for (let i = 0; i < 60; i++) {
    titel(`Zug ${i}`)
    await vi.advanceTimersByTimeAsync(16)
  }
  expect(setzen.mock.calls.length).toBeLessThanOrEqual(5)
  await vi.advanceTimersByTimeAsync(400)
  expect(liegt()).toEqual(["Zug 59"])
  setzen.mockRestore()
})

it("bleibt ohne Verbindung und bei einem Konflikt liegen, auch mit späteren Änderungen", async () => {
  put.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValue(fehler(409))
  titel("Eins")
  await vi.advanceTimersByTimeAsync(3000)
  expect(s().status).toBe("error")
  expect(liegt()).toEqual(["Eins"])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(s().status).toBe("conflict")
  titel("Zwei")
  await vi.advanceTimersByTimeAsync(1000)
  expect(liegt()).toEqual(["Zwei"])
  await s().discard()
  expect(liegt()).toEqual([])
})

it("Übernehmen speichert den Stand und räumt ihn weg, Rückgängig führt zurück", async () => {
  verwaist(JSON.stringify(lied(1, "Gerettet")))
  await s().open("p1", "s1")
  expect(s()).toMatchObject({ status: "saved", song: { title: "Alt" }, rescued: [{ at: 1000 }] })
  expect(await s().takeRescued()).toBe(true)
  expect(put.mock.calls[0][1]).toMatchObject({ title: "Gerettet", expected_version: 1 })
  expect(s()).toMatchObject({ status: "saved", song: { title: "Gerettet", version: 2 }, rescued: [] })
  await vi.advanceTimersByTimeAsync(0)
  expect(liegt()).toEqual([])
  s().undo()
  expect(s().song).toMatchObject({ title: "Alt", version: 2 })
})

it("Verwerfen löscht nur den gezeigten Stand, der neueste kommt zuerst", async () => {
  verwaist(JSON.stringify(lied(1, "Älter")), 1000, "a", "x")
  verwaist(JSON.stringify(lied(1, "Neuer")), 2000, "a", "y")
  await s().open("p1", "s1")
  expect(offen()).toEqual(["Neuer", "Älter"])
  s().dropRescued()
  await vi.advanceTimersByTimeAsync(0)
  expect(offen()).toEqual(["Älter"])
  expect(liegt()).toEqual(["Älter"])
  expect(put).not.toHaveBeenCalled()
})

it("Song inzwischen woanders geändert: Übernehmen schickt die alte Version und endet im Konflikt", async () => {
  verwaist(JSON.stringify(lied(1, "Gerettet")))
  get.mockImplementation(async () => lied(4, "Fremd"))
  put.mockRejectedValue(fehler(409))
  await s().open("p1", "s1")
  await s().takeRescued()
  expect(put.mock.calls[0][1]).toMatchObject({ expected_version: 1 })
  expect(s()).toMatchObject({ status: "conflict", song: { title: "Gerettet" } })
  await vi.advanceTimersByTimeAsync(1000)
  expect(liegt()).toEqual(["Gerettet"])          // auch ein Absturz jetzt verliert nichts
})

it("hat der Server den Inhalt schon, fragt niemand", async () => {
  verwaist(JSON.stringify(lied(1, "Alt")))
  get.mockImplementation(async () => lied(2, "Alt"))
  await s().open("p1", "s1")
  expect(offen()).toEqual([])
  await vi.advanceTimersByTimeAsync(0)
  expect(liegt()).toEqual([])
})

it("anderer Nutzer sieht ihn nicht, der Besitzer findet ihn wieder", async () => {
  titel("Geheim")
  auth.username = "b"
  dropForeignSong()
  await s().open("p1", "s1")
  expect(offen()).toEqual([])
  titel("Von B")
  await s().flush()
  await vi.advanceTimersByTimeAsync(1000)
  expect(liegt()).toEqual(["Geheim"])
  expect(put.mock.calls.map(([, body]) => (body as Song).title)).toEqual(["Von B"])
  auth.username = "a"
  dropForeignSong()
  await s().open("p1", "s1")
  expect(offen()).toEqual(["Geheim"])
})

it("kaputte Stände werden verworfen", async () => {
  const ohne = { ...lied(1, "X"), tracks: undefined }
  const falscheNote = lied(1, "X")
  falscheNote.patterns.p1.notes = [[0, 480, 999, 100]]
  const ohnePattern = { ...lied(1, "X"), patterns: {} }
  const vieleSpuren = { ...lied(1, "X"), tracks: Array.from({ length: 65 }, (_, i) => ({ ...lied().tracks[0], id: `t${i}` })) }
  const vieleAkkorde = { ...lied(1, "X"), chords: Array.from({ length: 20_001 }, (_, tick) => ({ tick, name: "C" })) }
  const zuGross = [vieleSpuren, vieleAkkorde, lied(1, "X".repeat(5_000)), { ...lied(1, "X"), lyrics: { ref: "x".repeat(4_000_001) } }].map((x) => JSON.stringify(x))
  const alle = [...zuGross, "{", "null", "[]", JSON.stringify(ohne), JSON.stringify(falscheNote), JSON.stringify(ohnePattern), JSON.stringify(lied(1, "X", "s2"))]
  alle.forEach((body, i) => verwaist(body, i, "a", `f${i}`))
  await s().open("p1", "s1")
  expect(offen()).toEqual([])
  await vi.advanceTimersByTimeAsync(0)
  expect(lager.rows.size).toBe(0)
  expect(isSong(lied())).toBe(true)
  const eis = (frozen: unknown) => ({ ...lied(), tracks: lied().tracks.map((t) => ({ ...t, frozen })) })
  expect([true, undefined, false, 1, null].map((x) => isSong(eis(x)))).toEqual([true, true, false, false, false])
})

it.each(["kaputt", "haengt"] as const)("Browserspeicher %s: Öffnen, Ändern und Speichern gehen weiter", async (wie) => {
  lager[wie] = true
  const auf = s().open("p1", "s1")
  await vi.advanceTimersByTimeAsync(2000)
  expect(await auf).toBe(true)
  titel("Neu")
  await vi.advanceTimersByTimeAsync(3000)
  expect(s()).toMatchObject({ status: "saved", song: { title: "Neu" } })
})

it("prüft die Zeilen des Beatcomputers wie der Server", () => {
  const mit = (rows: unknown) => {
    const song = lied()
    return isSong({ ...song, patterns: { p1: { ...song.patterns.p1, grid: { steps: 16, swing: 0, rows } } } })
  }
  const alle = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [String(i), { mute: true }]))
  for (const rows of [undefined, {}, alle, { 36: {} }, { 42: { mute: false, solo: true, swing: 0 } }]) expect(mit(rows)).toBe(true)
  for (const name of ["128", "-1", "007", "00", "36 ", "36\n", "٣", "1.5", "", "kick"]) expect(mit({ [name]: {} }), name).toBe(false)
  for (const row of [{ mute: 1 }, { mute: null }, { solo: "true" }, { swing: -0.1 }, { swing: 1.1 }, { swing: null }, { swing: NaN }, [], null]) {
    expect(mit({ 36: row }), JSON.stringify(row)).toBe(false)
  }
  for (const rows of [null, [], "36", true]) expect(mit(rows)).toBe(false)
})

it("prüft die Pattern-Plätze wie der Server", () => {
  const mit = (slots: unknown) => {
    const song = lied()
    const spur = {
      id: "t", name: "", role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
      instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [], slots,
    }
    return isSong({ ...song, tracks: [spur] })
  }
  const alle = Object.fromEntries([..."ABCDEFGH"].map((x) => [x, "p1"]))
  for (const slots of [undefined, {}, { C: "p1" }, alle]) expect(mit(slots), JSON.stringify(slots)).toBe(true)
  for (const slots of [{ I: "p1" }, { a: "p1" }, { "A\n": "p1" }, { A: "fehlt" }, { A: "toString" }, { A: null }, { A: 1 }, null, [], "A", true]) {
    expect(mit(slots), JSON.stringify(slots)).toBe(false)
  }
})

it("prüft eigene Samples wie der Server", () => {
  const mit = (pads: unknown) => {
    const spur = {
      id: "t", name: "", role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
      instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [], pads,
    }
    return isSong({ ...lied(), tracks: [spur] })
  }
  const pad = { source_rel: "tonstudio/clips/a.wav", start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 }
  const alle = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [String(i), pad]))
  for (const pads of [undefined, {}, alle]) expect(mit(pads)).toBe(true)
  for (const x of [{ start_s: 1, end_s: 1.5 }, { tune: -24 }, { tune: 23.5 }, { gain_db: -60 }, { gain_db: 24 }, { pan: -1 }, { pan: 1 }, { choke: 8 }, { source_rel: "a..b/..x.wav" }, { end_s: 86_400 }]) {
    expect(mit({ 36: { ...pad, ...x } }), JSON.stringify(x)).toBe(true)
  }
  for (const name of ["128", "-1", "036", "00", "36 ", "36\n", "1.5", "", "kick"]) expect(mit({ [name]: pad }), name).toBe(false)
  const falsch = [
    { source_rel: "" }, { source_rel: null }, { source_rel: "../x.wav" }, { source_rel: "a/../../x.wav" }, { source_rel: "/etc/x.wav" }, { source_rel: "a\0.wav" }, { end_s: 86_401 }, { start_s: -1 }, { start_s: null }, { end_s: 0 }, { start_s: 2, end_s: 1 }, { end_s: undefined }, { tune: 24.1 },
    { gain_db: 25 }, { pan: 1.1 }, { choke: 9 }, { choke: 0.5 }, { choke: undefined }, ...["start_s", "end_s", "tune", "gain_db", "pan", "choke"].flatMap((k) => [{ [k]: NaN }, { [k]: Infinity }, { [k]: "1" }]),
  ]
  for (const x of falsch) expect(mit({ 36: { ...pad, ...x } }), Object.entries(x).join()).toBe(false)
  for (const pads of [null, [], "36", true, { 36: null }, { 36: [pad] }]) expect(mit(pads), JSON.stringify(pads)).toBe(false)
})

it("prüft Gruppen: vorhanden, einmalig, Spuren beieinander", () => {
  const spur = (id: string, group?: string) => ({
    id, name: id, role: "full", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "audio", clips: [], ...(group && { group }),
  })
  const g = (id: string) => ({ id, name: "", color: null, mute: false, solo: false })
  const mit = (groups: unknown, ...tracks: unknown[]) => isSong({ ...lied(), tracks, groups })
  expect(mit([g("g1"), g("g2")], spur("a", "g1"), spur("b", "g1"), spur("c"), spur("d", "g2"))).toBe(true)
  expect(mit([g("g1")], spur("a", "g1"), spur("b"), spur("c", "g1"))).toBe(false)
  expect(mit([g("g1")], spur("a", "g2"))).toBe(false)
  expect(mit(undefined, spur("a", "g1"))).toBe(false)
  expect(mit([g("g1"), g("g1")], spur("a", "g1"))).toBe(false)
  expect(mit([{ ...g("g1"), mute: 1 }], spur("a", "g1"))).toBe(false)
})
