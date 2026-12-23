// API-Aufrufe für eigene Klangbänke: richtige Adressen, Datei im Formularfeld „file“.
import { beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({ get: vi.fn(), postForm: vi.fn(), delete: vi.fn() }))
vi.mock("@/shared/api-client", () => ({ api }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ token: "" }) } }))

import { tonstudioApi } from "./api"

const URL = "/modules/tonstudio/projects/p1/soundfonts"
beforeEach(() => { vi.clearAllMocks() })

describe("eigene Klangbänke", () => {
  it("listet, lädt hoch und löscht je Projekt", async () => {
    const file = new File(["RIFF"], "Flügel.sf2")
    await tonstudioApi.soundfonts("p1")
    await tonstudioApi.uploadSoundfont("p1", file)
    await tonstudioApi.deleteSoundfont("p1", "c".repeat(32))
    expect(api.get).toHaveBeenCalledWith(URL)
    const [url, form] = api.postForm.mock.calls[0]
    expect(url).toBe(URL)
    expect((form as FormData).get("file")).toMatchObject({ name: "Flügel.sf2", size: 4 })
    expect(api.delete).toHaveBeenCalledWith(`${URL}/${"c".repeat(32)}`)
  })
})
