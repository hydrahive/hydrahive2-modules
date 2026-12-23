// Speichern im Studio: nichts geht still verloren, nie zwei Anfragen gleichzeitig, ein Konflikt hält an.
import { beforeEach, describe, expect, it, vi } from "vitest"

const { get, put, post, auth } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), auth: { username: "a", token: "" } }))
vi.mock("@/shared/api-client", () => ({ api: { get, put, post } }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => auth } }))

import type { Song } from "../types"
import { dropForeignSong, useStudio } from "./store"

const lied = (id = "s1", version = 1, title = "Alt") => ({ id, version, title, updated_at: "" }) as Song
const s = () => useStudio.getState()
const titel = (title: string) => s().change("title", (x) => ({ ...x, title }))
const fehler = (status?: number) => Object.assign(new Error(`Fehler ${status}`), { status })
/** Anfrage, die erst auf Zuruf antwortet */
function haengt() {
  let antwort!: (v: unknown) => void
  put.mockImplementationOnce(() => new Promise((r) => { antwort = r }))
  return (v: unknown) => antwort(v)
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  auth.username = "a"
  get.mockImplementation(async (url: string) => lied(url.split("/").at(-1)))
  put.mockImplementation(async (_: string, body: Song) => ({ ...body, version: body.version + 1 }))
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
})

describe("Speichern", () => {
  it("2 Sekunden nach der letzten Änderung, einmal und mit erwarteter Version", async () => {
    titel("A")
    await vi.advanceTimersByTimeAsync(1500)
    titel("AB")
    await vi.advanceTimersByTimeAsync(1999)
    expect(put).not.toHaveBeenCalled()
    expect(s().status).toBe("dirty")
    await vi.advanceTimersByTimeAsync(1)
    expect(put).toHaveBeenCalledExactlyOnceWith("/modules/tonstudio/projects/p1/songs/s1", expect.objectContaining({ title: "AB", expected_version: 1 }))
    expect(s()).toMatchObject({ status: "saved", lastChange: "title", song: { version: 2 } })
  })

  it("ohne Änderung passiert nichts", async () => {
    s().change("nichts", (x) => x)
    await vi.advanceTimersByTimeAsync(5000)
    expect(s().status).toBe("saved")
    expect(put).not.toHaveBeenCalled()
  })

  it("nie zwei gleichzeitig: Änderungen während des Speicherns gehen danach mit neuer Version raus", async () => {
    const antwort = haengt()
    titel("A")
    await vi.advanceTimersByTimeAsync(2000)
    titel("AB")
    await vi.advanceTimersByTimeAsync(9000)
    expect(put).toHaveBeenCalledTimes(1)
    antwort(lied("s1", 2, "A"))
    await vi.advanceTimersByTimeAsync(0)
    expect(put).toHaveBeenCalledTimes(2)
    expect(put.mock.calls[1][1]).toMatchObject({ title: "AB", expected_version: 2 })
    expect(s()).toMatchObject({ status: "saved", song: { title: "AB", version: 3 } })
  })

  it("Verbindung weg: Änderung bleibt, neuer Versuch nach 10 Sekunden", async () => {
    put.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    titel("A")
    await vi.advanceTimersByTimeAsync(2000)
    expect(s()).toMatchObject({ status: "error", error: "", song: { title: "A" } })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s().status).toBe("saved")
  })

  it("abgelehnte Daten werden nicht im Kreis geschickt", async () => {
    put.mockRejectedValue(fehler(422))
    titel("A")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(put).toHaveBeenCalledTimes(1)
    expect(s()).toMatchObject({ status: "error", error: "Fehler 422" })
  })
})

describe("Konflikt (409)", () => {
  beforeEach(async () => {
    put.mockRejectedValue(fehler(409))
    titel("Meins")
    await vi.advanceTimersByTimeAsync(2000)
  })

  it("hält an, auch bei weiteren Änderungen", async () => {
    titel("Meins 2")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(put).toHaveBeenCalledTimes(1)
    expect(s()).toMatchObject({ status: "conflict", song: { title: "Meins 2" } })
    expect(await s().open("p1", "s2")).toBe(false)
    expect(s().song?.id).toBe("s1")
  })

  it("neu laden nimmt den Stand vom Server", async () => {
    get.mockResolvedValue(lied("s1", 7, "Fremd"))
    await s().discard()
    expect(s()).toMatchObject({ status: "saved", song: { title: "Fremd", version: 7 } })
  })

  it("als neuen Song speichern behält den eigenen Stand", async () => {
    post.mockImplementation(async (_: string, body: Song) => ({ ...body, id: "neu", version: 1 }))
    await s().saveAsNew("Meins (Kopie)")
    expect(s()).toMatchObject({ status: "saved", song: { id: "neu", title: "Meins (Kopie)" } })
  })

  it("scheitert der Ausweg, bleibt der eigene Stand", async () => {
    post.mockRejectedValue(fehler())
    await expect(s().saveAsNew("X")).rejects.toThrow()
    expect(s()).toMatchObject({ status: "conflict", song: { title: "Meins" } })
  })
})

describe("Wechsel", () => {
  it("speichert zuerst, dann öffnet es den anderen Song", async () => {
    titel("Neu")
    expect(await s().open("p1", "s2")).toBe(true)
    expect(put).toHaveBeenCalledTimes(1)
    expect(s()).toMatchObject({ status: "saved", song: { id: "s2" } })
  })

  it("lässt sich nicht speichern: der alte Song bleibt offen", async () => {
    put.mockRejectedValue(fehler())
    titel("Neu")
    expect(await s().open("p1", "s2")).toBe(false)
    expect(await s().adopt("p1", lied("s3"))).toBe(false)
    expect(await s().close()).toBe(false)
    expect(s().song).toMatchObject({ id: "s1", title: "Neu" })
  })

  it("schnell hintereinander gewählt: der letzte gilt", async () => {
    let langsam!: (v: Song) => void
    get.mockImplementationOnce(() => new Promise((r) => { langsam = r }))
    const erster = s().open("p1", "s2")
    await vi.advanceTimersByTimeAsync(0)
    expect(await s().open("p1", "s3")).toBe(true)
    langsam(lied("s2"))
    expect(await erster).toBe(false)
    expect(s().song?.id).toBe("s3")
  })

  it("holt fremde Änderungen nur, wenn hier nichts offen ist", async () => {
    get.mockResolvedValue(lied("s1", 5, "Umbenannt"))
    titel("Meins")
    await s().refresh()
    expect(s().song?.title).toBe("Meins")
    await s().flush()
    await s().refresh()
    expect(s().song?.title).toBe("Umbenannt")
  })
})

it("anderer Nutzer im selben Fenster: speichert nicht unter seinem Namen und sieht nichts", async () => {
  titel("Geheim")
  auth.username = "b"
  expect(await s().flush()).toBe(false)
  expect(put).not.toHaveBeenCalled()
  dropForeignSong()
  expect(s().song).toBeNull()
})
