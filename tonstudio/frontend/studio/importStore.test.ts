// Neuer Song aus Vorlage oder leer: was an den Server geht, und dass bei Problemen kein Song unbemerkt entsteht.
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Song, SongDraft } from "../types"

const { createSong, importSong } = vi.hoisted(() => ({ createSong: vi.fn(), importSong: vi.fn() }))
vi.mock("../api", async (original) => ({ ...await original<object>(), tonstudioApi: { createSong, importSong } }))
const { useImport } = await import("./importStore")
const { useStudio } = await import("./store")

const flush = vi.fn(), adopt = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  createSong.mockImplementation(async (_: string, title: string) => ({ id: "leer", title }))
  importSong.mockImplementation(async (_: string, song: SongDraft) => ({ ...song, id: "neu" }) as Song)
  flush.mockResolvedValue(true)
  adopt.mockResolvedValue(true)
  useStudio.setState({ flush, adopt })
  useImport.setState({ step: null, opened: null, failure: null })
})

describe("neuer Song", () => {
  it("Vorlage: ganzer Song mit Titel, danach offen und ohne Bericht", async () => {
    expect(await useImport.getState().begin("p", "rock", "Mein Lied")).toBe(true)
    const song = importSong.mock.calls[0][1] as Song
    expect([song.title, song.bpm, song.tracks.length]).toEqual(["Mein Lied", 124, 4])
    expect(adopt).toHaveBeenCalledWith("p", expect.objectContaining({ id: "neu" }))
    expect(useImport.getState()).toMatchObject({ step: null, opened: null, failure: null })
  })
  it("leer: nur der Titel geht hinaus", async () => {
    await useImport.getState().begin("p", "blank", "Neu")
    expect(createSong).toHaveBeenCalledWith("p", "Neu")
    expect(importSong).not.toHaveBeenCalled()
  })
  it("ist der offene Song nicht gesichert, entsteht keiner", async () => {
    flush.mockResolvedValue(false)
    expect(await useImport.getState().begin("p", "rock", "X")).toBe(false)
    expect(importSong).not.toHaveBeenCalled()
    expect(useImport.getState().failure).toEqual({ kind: "blocked" })
  })
  it("ein Doppelklick legt nur einen Song an, ein Fehler gibt den Knopf wieder frei", async () => {
    const { begin } = useImport.getState()
    expect(await Promise.all([begin("p", "folk", "A"), begin("p", "folk", "A")])).toEqual([true, false])
    expect(importSong).toHaveBeenCalledTimes(1)
    importSong.mockRejectedValue(new TypeError("Failed to fetch"))
    expect(await begin("p", "folk", "B")).toBe(false)
    expect(useImport.getState()).toMatchObject({ step: null, failure: { kind: "error" } })
  })
})
