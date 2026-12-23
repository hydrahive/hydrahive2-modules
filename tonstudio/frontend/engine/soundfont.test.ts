import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAuthStore } from "@/features/auth/useAuthStore"
import { loadSoundfont } from "./soundfont"

const FILE = readFileSync(join(__dirname, "../../backend/assets/FluidR3Mono_GM.sf3"))
const SHA = "8a3141fa94f096648795266261b277bfaedb1f9427ca3fc3549badff179639d1"

function fakeCaches() {
  const store = new Map<string, Response>()
  const cache = {
    match: async (k: string) => store.get(k)?.clone(),
    put: async (k: string, r: Response) => { store.set(k, r) },
    keys: async () => [...store.keys()].map((k) => ({ url: `https://hh.test${k}` })),
    delete: async (r: { url: string }) => store.delete(new URL(r.url).pathname),
  }
  return { store, cache, api: { open: async () => cache } }
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(new Uint8Array(FILE)))
  vi.stubGlobal("fetch", fetchMock)
  useAuthStore.setState({ token: "tok" })
})
afterEach(() => { vi.unstubAllGlobals() })

describe("eigene Klangbänke", () => {
  const ID = "c".repeat(32)
  const own = { projectId: "projekt/1", sha256: "ab".repeat(32) }

  it("lädt aus dem Projekt und merkt sie sich unter ihrer SHA-256", async () => {
    const c = fakeCaches()
    vi.stubGlobal("caches", c.api)
    expect((await loadSoundfont(ID, own)).byteLength).toBe(FILE.length)
    expect((await loadSoundfont(ID, own)).byteLength).toBe(FILE.length)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/modules/tonstudio/projects/projekt%2F1/soundfonts/${ID}?v=${own.sha256}`)
    expect(init.headers.Authorization).toBe("Bearer tok")
    expect([...c.store.keys()]).toEqual([`/tonstudio-soundfont/${ID}/${own.sha256}`])
  })

  it("holt mitgelieferte und eigene nebeneinander, ohne sie zu verwechseln", async () => {
    const c = fakeCaches()
    vi.stubGlobal("caches", c.api)
    await Promise.all([loadSoundfont("builtin"), loadSoundfont(ID, own), loadSoundfont(ID, own)])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(c.store.size).toBe(2)
  })

  it("ohne Projekt und SHA-256 → Fehlercode statt falscher Klänge", async () => {
    await expect(loadSoundfont(ID)).rejects.toMatchObject({ code: "soundfont_unavailable" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("gelöschte Bank (404) → Fehlercode, nichts wird gemerkt", async () => {
    const c = fakeCaches()
    vi.stubGlobal("caches", c.api)
    fetchMock.mockImplementationOnce(async () => new Response("{}", { status: 404 }))
    await expect(loadSoundfont(ID, own)).rejects.toMatchObject({ code: "soundfont_unavailable" })
    expect(c.store.size).toBe(0)
  })
})

describe("loadSoundfont", () => {
  it("lädt einmal vom Server, danach aus dem Browser-Speicher, mit SHA-256 als Schlüssel", async () => {
    const c = fakeCaches()
    vi.stubGlobal("caches", c.api)
    expect((await loadSoundfont("builtin")).byteLength).toBe(FILE.length)
    expect((await loadSoundfont("builtin")).byteLength).toBe(FILE.length)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/modules/tonstudio/soundfonts/builtin?v=${SHA}`)
    expect(init.headers.Authorization).toBe("Bearer tok")
    expect([...c.store.keys()][0]).toContain(SHA)
  })

  it("gibt jedes Mal eine frische Kopie, auch wenn die erste an den Worklet übergeben wurde", async () => {
    vi.stubGlobal("caches", fakeCaches().api)
    const [a, b] = await Promise.all([loadSoundfont("builtin"), loadSoundfont("builtin")])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    structuredClone(a, { transfer: [a] })
    expect(a.byteLength).toBe(0)
    expect(b.byteLength).toBe(FILE.length)
    expect((await loadSoundfont("builtin")).byteLength).toBe(FILE.length)
  })

  it("räumt einen alten Stand derselben Klangbank weg, fremde bleiben", async () => {
    const c = fakeCaches()
    c.store.set("/tonstudio-soundfont/builtin/alt", new Response("x"))
    c.store.set("/tonstudio-soundfont/eigene/abc", new Response("x"))
    vi.stubGlobal("caches", c.api)
    await loadSoundfont("builtin")
    expect([...c.store.keys()].sort()).toEqual([`/tonstudio-soundfont/builtin/${SHA}`, "/tonstudio-soundfont/eigene/abc"])
  })

  it.each([
    ["fehlt", undefined],
    ["verweigert", { open: async () => { throw new Error("SecurityError") } }],
    ["ist voll", { open: async () => ({ ...fakeCaches().cache, put: async () => { throw new Error("Quota") } }) }],
  ])("lädt direkt, wenn der Browser-Speicher %s", async (_, api) => {
    vi.stubGlobal("caches", api)
    expect((await loadSoundfont("builtin")).byteLength).toBe(FILE.length)
  })

  it.each([
    ["Serverfehler", async () => new Response("nein", { status: 500 })],
    ["kein Netz", async () => { throw new TypeError("Failed to fetch") }],
    ["falscher Inhalt", async () => new Response("<html>Anmeldung</html>")],
  ])("%s → eigener Fehlercode, nichts wird gemerkt", async (_, impl) => {
    const c = fakeCaches()
    vi.stubGlobal("caches", c.api)
    fetchMock.mockImplementationOnce(impl)
    await expect(loadSoundfont("builtin")).rejects.toMatchObject({ code: "soundfont_unavailable" })
    expect(c.store.size).toBe(0)
    expect((await loadSoundfont("builtin")).byteLength).toBe(FILE.length)
  })
})
