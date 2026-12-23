// Reihenfolge beim Import: lesen und prüfen → Original hochladen → zuletzt der Song. Nie ein halber Song.
import { beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), postForm: vi.fn() }))
vi.mock("@/shared/api-client", () => ({ api }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ token: "" }) } }))

import { importMidi } from "./importMidi"
import { note, smf, text, track } from "./testfile"

const gut = () => new File([smf(1, 480, [track([text(0, 3, "Lied"), text(0, 2, "© Test"), ...note(0, 9, 0, 60)])])], "lied.mid")
const REF = `tonstudio/scores/${"a".repeat(32)}.mid`

beforeEach(() => {
  vi.resetAllMocks()
  api.postForm.mockResolvedValue({ id: "a".repeat(32), source_rel: REF })
  api.post.mockImplementation(async (_url: string, body: object) => ({ ...body, id: "s1", version: 1 }))
})

describe("importMidi", () => {
  it("legt erst das Original ab, dann den Song mit Verweis darauf", async () => {
    const file = gut()
    const { song, report } = await importMidi("p1", file)
    expect(api.postForm.mock.calls[0][0]).toBe("/modules/tonstudio/projects/p1/scores")
    expect((api.postForm.mock.calls[0][1] as FormData).get("file")).toMatchObject({ name: "lied.mid", size: file.size })
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post.mock.calls[0][0]).toBe("/modules/tonstudio/projects/p1/songs")
    expect(api.postForm.mock.invocationCallOrder[0]).toBeLessThan(api.post.mock.invocationCallOrder[0])
    expect(song).toMatchObject({ id: "s1", score: { ref: REF, copyright: "© Test", file_name: "lied.mid" } })
    expect(report).toMatchObject({ tracks: 1, notes: 1, copyright: "© Test" })
  })

  it.each([
    ["kaputt", new File(["MThd kaputt"], "x.mid"), "damaged"],
    ["leer", new File([], "x.mid"), "empty"],
    ["ohne Noten", new File([smf(1, 480, [track([])])], "x.mid"), "no_notes"],
  ])("%s: nichts geht an den Server", async (_, file, code) => {
    await expect(importMidi("p1", file)).rejects.toMatchObject({ code })
    expect(api.postForm).not.toHaveBeenCalled()
    expect(api.post).not.toHaveBeenCalled()
  })

  it("zu groß: abgelehnt, ohne die Datei zu lesen", async () => {
    const file = gut()
    Object.defineProperty(file, "size", { value: 10 * 1024 * 1024 + 1 })
    const lesen = vi.spyOn(file, "arrayBuffer")
    await expect(importMidi("p1", file)).rejects.toMatchObject({ code: "too_big", message: expect.stringContaining("10 MB") })
    expect(lesen).not.toHaveBeenCalled()
    expect(api.postForm).not.toHaveBeenCalled()
  })

  it("scheitert das Hochladen, entsteht kein Song", async () => {
    api.postForm.mockRejectedValue(new Error("413"))
    await expect(importMidi("p1", gut())).rejects.toThrow("413")
    expect(api.post).not.toHaveBeenCalled()
  })
})
