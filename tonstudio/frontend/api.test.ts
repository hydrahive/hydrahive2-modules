// Audiodateien laden: Das Token gehört in den Kopf der Anfrage, nicht in die Adresse.
import { afterEach, expect, it, vi } from "vitest"

const login = { token: "ge heim" as string | null }
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => login } }))

import { audioUrl, fetchAudio } from "./api"

afterEach(() => vi.unstubAllGlobals())

it("fetchAudio schickt das Token im Kopf und reicht das Abbruchsignal weiter, <audio> bekommt es in der Adresse", async () => {
  const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response())
  vi.stubGlobal("fetch", fetched)
  const { signal } = new AbortController()
  await fetchAudio("p/1", "a b&c.wav", { signal })
  const url = "/api/modules/tonstudio/projects/p%2F1/file?rel=a%20b%26c.wav"
  expect(fetched).toHaveBeenCalledWith(url, { signal, headers: { Authorization: "Bearer ge heim" } })
  expect(audioUrl("p/1", "a b&c.wav")).toBe(`${url}&token=ge%20heim`)
  login.token = null
  await fetchAudio("p", "a.wav")
  expect(fetched.mock.calls[1][1]).toEqual({ headers: {} })
})
