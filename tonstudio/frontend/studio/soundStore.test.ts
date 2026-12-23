import { beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), postForm: vi.fn(), delete: vi.fn() }))
vi.mock("@/shared/api-client", () => ({ api }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { Song, Soundfont } from "../types"
import { isMissing, useSounds } from "./soundStore"
import { useStudio } from "./store"

const bank = (id: string) => ({ id, name: `${id}.sf2` }) as Soundfont
const s = () => useSounds.getState()
const ids = () => s().banks?.map((b) => b.id)

beforeEach(async () => {
  vi.resetAllMocks()
  useStudio.setState({ song: null, status: "saved" })
  useSounds.setState({ projectId: "", banks: null, presets: {}, busy: null })
  api.get.mockResolvedValue([bank("x")])
  await s().load("p1")
})

describe("Klangbänke des Projekts", () => {
  it("fehlt eine benutzte Klangbank, fällt es erst mit bekannter Liste auf", () => {
    expect([isMissing(null, "y"), isMissing(s().banks, "y"), isMissing(s().banks, "x"), isMissing([], "builtin")]).toEqual([false, true, false, false])
  })
  it("Klänge kommen je Klangbank einmal, mitgelieferte über die eigene Adresse", async () => {
    api.get.mockResolvedValue([])
    await Promise.all([s().need("x"), s().need("x"), s().need("builtin")])
    await s().need("x")
    expect(api.get.mock.calls.slice(1).map((c) => c[0])).toEqual([
      "/modules/tonstudio/projects/p1/soundfonts/x/presets", "/modules/tonstudio/soundfonts/builtin/presets"])
  })
  it("späte Antwort des vorigen Projekts wird verworfen", async () => {
    let spaet!: (v: unknown) => void
    api.get.mockImplementationOnce(() => new Promise((r) => { spaet = r })).mockResolvedValueOnce([bank("neu")])
    const alt = s().load("p2")
    await s().load("p3")
    spaet([bank("alt")])
    await alt
    expect(ids()).toEqual(["neu"])
  })
  it("Hochladen und Löschen ändern die Liste, ein Fehler nicht", async () => {
    api.postForm.mockResolvedValueOnce(bank("y")).mockRejectedValueOnce(new Error("abgelehnt"))
    await s().upload(new File([], "y.sf2"))
    expect(ids()).toEqual(["y", "x"])
    await expect(s().upload(new File([], "z.sf2"))).rejects.toThrow("abgelehnt")
    api.delete.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("benutzt"))
    expect(await s().remove("y")).toBe(true)
    await expect(s().remove("x")).rejects.toThrow("benutzt")
    expect(ids()).toEqual(["x"])
    expect(s().busy).toBeNull()
  })
  it("vor dem Löschen wird der offene Song gespeichert, sonst passiert nichts", async () => {
    await useStudio.getState().adopt("p1", { id: "s1", version: 1, title: "A" } as Song)
    useStudio.getState().change("t", (x) => ({ ...x, title: "B" }))
    api.put.mockRejectedValue(new TypeError("weg"))
    expect(await s().remove("x")).toBe(false)
    expect(api.delete).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(useStudio.getState().status).toBe("error"))
    useStudio.setState({ status: "saved" })
  })
})
