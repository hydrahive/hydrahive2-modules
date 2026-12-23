// Rückgängig und Wiederholen zusammen mit dem Speichern: Der Server vergibt Versionen wie im Betrieb und lehnt alte ab.
import { beforeEach, describe, expect, it, vi } from "vitest"

const { get, put, post, auth } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), auth: { username: "a", token: "" } }))
vi.mock("@/shared/api-client", () => ({ api: { get, put, post } }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => auth } }))

import type { Song } from "../types"
import { CLICK_PAUSE_MS, grab, keepSame, MAX_STEPS } from "./history"
import { useStudio } from "./store"
import { setGain, toggleMute } from "./trackEdits"

const s = () => useStudio.getState()
const lied = () => ({
  id: "s1", format: "hydrahive.song", format_version: 2, version: 1, title: "Alt", created_at: "c", updated_at: "u1",
  patterns: { p: { name: "P", length: 960, notes: [[0, 10, 60, 100]], events: [] } },
  tracks: ["a", "b"].map((id) => ({ id, kind: "midi", gain_db: 0, mute: false, parts: [] })),
}) as unknown as Song
let server: Song
const warte = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const titel = (title: string) => s().change("title", (x) => ({ ...x, title }))
const regler = (db: number, id = "a") => s().change("gain", (x) => setGain(x, id, db), `gain ${id}`)
const db = (i = 0) => s().song!.tracks[i].gain_db
const schritte = () => [s().past.length, s().future.length]

function speichern({ expected_version, ...body }: Song & { expected_version: number }): Song {
  if (expected_version !== server.version) throw Object.assign(new Error("Konflikt"), { status: 409 })
  server = JSON.parse(JSON.stringify({ ...body, version: server.version + 1, updated_at: `u${server.version + 1}` }))
  return JSON.parse(JSON.stringify(server))
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  server = lied()
  get.mockImplementation(async () => JSON.parse(JSON.stringify(server)))
  put.mockImplementation(async (_: string, body: Song & { expected_version: number }) => speichern(body))
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  await warte(5000)
})

describe("Verlauf", () => {
  it("nimmt 250 Schritte einzeln zurück und wiederholt sie", () => {
    const start = s().song!
    for (let i = 1; i <= 250; i++) titel(`T${i}`)
    for (let i = 249; i >= 1; i--) { s().undo(); expect(s().song!.title).toBe(`T${i}`) }
    s().undo()
    expect(s().song).toEqual(start)
    expect(schritte()).toEqual([0, 250])
    s().undo()
    for (let i = 1; i <= 250; i++) { s().redo(); expect(s().song!.title).toBe(`T${i}`) }
    s().redo()
    expect(schritte()).toEqual([250, 0])
  })
  it("vergisst nur die ältesten", () => {
    for (let i = 1; i <= MAX_STEPS + 50; i++) titel(`T${i}`)
    while (s().past.length) s().undo()
    expect(s().song!.title).toBe("T50")
    expect(s().future).toHaveLength(MAX_STEPS)
  })
  it("nennt den nächsten Schritt, eine neue Änderung verwirft das Wiederholen", () => {
    titel("A")
    s().change("mute", (x) => toggleMute(x, "a"))
    s().undo()
    expect([s().past.at(-1)?.label, s().future.at(-1)?.label]).toEqual(["title", "mute"])
    s().change("nichts", (x) => x)
    expect(schritte()).toEqual([1, 1])
    titel("B")
    expect(schritte()).toEqual([2, 0])
  })
  it("eine Änderung, die scheitert, hinterlässt nichts", () => {
    expect(() => s().change("x", () => { throw new Error("zu viel") })).toThrow("zu viel")
    expect([schritte(), s().status]).toEqual([[0, 0], "saved"])
  })
})

describe("Reglerzug", () => {
  it("ist ein Schritt, auch mit langer Pause und Speichern mittendrin", async () => {
    grab()
    for (const v of [-1, -2, -3]) regler(v)
    await warte(5000)
    expect(s().status).toBe("saved")
    regler(-9)
    expect(schritte()).toEqual([1, 0])
    s().undo()
    expect(db()).toBe(0)
    s().redo()
    expect(db()).toBe(-9)
  })
  it("neu angefasst, andere Spur und nach Rückgängig ist es ein neuer", async () => {
    grab(); regler(-1)
    await warte(CLICK_PAUSE_MS + 1)
    grab(CLICK_PAUSE_MS); regler(-2)
    expect(schritte()).toEqual([2, 0])
    regler(-5, "b")
    regler(-3)
    expect(schritte()).toEqual([4, 0])
    s().undo(); s().undo()
    expect([db(0), db(1)]).toEqual([-2, 0])
    regler(-7)
    expect(schritte()).toEqual([3, 0])
    s().undo()
    expect(db()).toBe(-2)
  })
  it("Doppelklick und gehaltene Taste bleiben ein Schritt", async () => {
    grab(CLICK_PAUSE_MS); regler(-20)
    await warte(200)
    grab(CLICK_PAUSE_MS); regler(0.5)
    for (let i = 0; i < 40; i++) { await warte(600); grab(); regler(i / 2 - 30) }
    expect(schritte()).toEqual([1, 0])
  })
})

describe("mit dem Speichern", () => {
  it("nach dem Speichern: neue Version bleibt, kein Konflikt", async () => {
    titel("A")
    await warte(2000)
    titel("B")
    await warte(2000)
    s().undo(); s().undo()
    expect(s()).toMatchObject({ status: "dirty", song: { title: "Alt", version: 3, updated_at: "u3" } })
    await warte(2000)
    expect(s()).toMatchObject({ status: "saved", song: { title: "Alt", version: 4 } })
    s().redo()
    await warte(2000)
    expect([server.title, server.version, s().status]).toEqual(["A", 5, "saved"])
    expect(schritte()).toEqual([1, 1])
  })
  it("während des Speicherns: Der zurückgenommene Stand geht danach mit neuer Version raus", async () => {
    let antwort!: () => void
    put.mockImplementationOnce((_: string, body: Song & { expected_version: number }) =>
      new Promise((r) => { antwort = () => r(speichern(body)) }))
    titel("A")
    await warte(2000)
    expect(s().status).toBe("saving")
    s().undo()
    await warte(9000)
    expect(put).toHaveBeenCalledTimes(1)
    antwort()
    await warte(0)
    expect([server.title, server.version, s().status]).toEqual(["Alt", 3, "saved"])
    s().redo()
    await warte(2000)
    expect([server.title, server.version, s().status]).toEqual(["A", 4, "saved"])
  })
  it("nach dem Speichern liegen Noten und Spuren nicht doppelt im Speicher", async () => {
    const vorher = s().song!
    regler(-3)
    await warte(2000)
    const { song } = s()
    expect(song!.version).toBe(2)
    expect(song!.patterns).toBe(vorher.patterns)
    expect(song!.tracks[1]).toBe(vorher.tracks[1])
  })
  it("im Konflikt geht es weiter, gespeichert wird erst nach der Entscheidung", async () => {
    server.version = 7
    titel("Meins")
    titel("Meins 2")
    await warte(2000)
    s().undo()
    await warte(60_000)
    expect(put).toHaveBeenCalledTimes(1)
    expect(s()).toMatchObject({ status: "conflict", song: { title: "Meins" } })
  })
  it("Neu laden, Kopie, anderer Song und fremder Stand leeren den Verlauf", async () => {
    post.mockImplementation(async (_: string, body: Song) => ({ ...body, id: "neu", version: 1 }))
    const wege = [
      () => s().discard(), () => s().saveAsNew("Kopie"), () => s().open("p1", "s2"),
      async () => { await s().flush(); server = { ...server, version: 99 }; await s().refresh() },
    ]
    for (const weg of wege) {
      server = lied()
      await s().discard()
      titel("A"); titel("B"); s().undo()
      expect(schritte()).toEqual([1, 1])
      await weg()
      expect(schritte()).toEqual([0, 0])
      const { song } = s()
      s().undo(); s().redo()
      expect(s().song).toBe(song)
    }
  })
  it("Auffrischen ohne fremde Änderung behält den Verlauf", async () => {
    titel("A")
    await s().flush()
    await s().refresh()
    expect(schritte()).toEqual([1, 0])
  })
})

it("keepSame übernimmt, was der Server ändert, und behält alles andere", () => {
  const alt = { a: [1, 2], b: { x: 1, y: [3] }, weg: 1, t: "" as unknown }
  const neu = keepSame(alt, { a: [1, 2], b: { x: 2, y: [3] }, neu: [], t: null } as unknown as typeof alt)
  expect(neu).toEqual({ a: [1, 2], b: { x: 2, y: [3] }, neu: [], t: null })
  expect([neu.a === alt.a, neu.b.y === alt.b.y, neu.b === alt.b]).toEqual([true, true, false])
  expect(keepSame(alt, JSON.parse(JSON.stringify(alt)))).toBe(alt)
  expect(keepSame([1, 2], [1])).toEqual([1])
  expect(keepSame<unknown>([], {})).toEqual({})
})
