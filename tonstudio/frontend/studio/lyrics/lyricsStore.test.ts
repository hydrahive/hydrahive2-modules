import { beforeEach, expect, it, vi } from "vitest"

const server = vi.hoisted(() => ({ version: 0, text: "", puts: [] as [string, number][], weg: false, warte: null as Promise<void> | null }))
vi.mock("../../api", () => ({ tonstudioApi: {
  lyrics: async () => { if (server.weg) throw new Error("offline"); return { version: server.version, text: server.text } },
  saveLyrics: async (_p: string, _s: string, text: string, expected: number) => {
    server.puts.push([text, expected]); await server.warte
    if (server.weg) throw new Error("offline")
    if (text !== server.text) { if (expected !== server.version) throw Object.assign(new Error("Konflikt"), { status: 409 }); server.version++; server.text = text }
    return { version: server.version, text: server.text }
  },
} }))

import { editLyrics, keepMine, loadLyrics, lyricsToExport, readyToSing, restoreLyrics, saveLyrics, sungVersion, takeOther, useLyrics } from "./lyricsStore"

const d = () => useLyrics.getState().songs.s
beforeEach(async () => { Object.assign(server, { version: 1, text: "Eins", puts: [], weg: false, warte: null }); useLyrics.setState({ songs: {} }); await loadLyrics("p", "s") })

it("lädt, speichert nur Geändertes, gleichzeitige Aufrufe ergeben eine Version", async () => {
  expect(await saveLyrics("s")).toBe(true); expect(server.puts).toEqual([])
  editLyrics("s", "Zwei"); expect(await Promise.all([saveLyrics("s"), saveLyrics("s")])).toEqual([true, true])
  expect([server.puts, d().version, d().saved]).toEqual([[["Zwei", 1]], 2, "Zwei"])
})
it("wer beim Speichern weitertippt, behält sein Feld, danach geht der Rest hinaus", async () => {
  let los = () => {}; server.warte = new Promise((ok) => { los = ok })
  editLyrics("s", "A"); const a = saveLyrics("s"); editLyrics("s", "AB"); const b = saveLyrics("s"); los()
  expect(await Promise.all([a, b])).toEqual([true, true]); expect([server.text, d().text, d().version]).toEqual(["AB", "AB", 3])
})
it("Konflikt: Getipptes bleibt, nichts wird überschrieben, beide Auswege gehen", async () => {
  Object.assign(server, { version: 2, text: "Fremd" }); editLyrics("s", "Meins")
  expect(await saveLyrics("s")).toBe(false); expect(d()).toMatchObject({ text: "Meins", error: "Konflikt", conflict: { version: 2, text: "Fremd" } })
  const { length } = server.puts; expect(await saveLyrics("s")).toBe(false); expect(server.puts).toHaveLength(length)
  expect(await keepMine("s")).toBe(true); expect([server.version, server.text, d().conflict, d().error]).toEqual([3, "Meins", null, null])
  Object.assign(server, { version: 4, text: "Wieder" }); editLyrics("s", "x"); await saveLyrics("s"); takeOther("s"); expect(d()).toMatchObject({ text: "Wieder", version: 4, conflict: null })
})
it("Songwechsel und Fehler verlieren nichts, neu laden überschreibt nichts Ungespeichertes", async () => {
  editLyrics("s", "Neu"); server.weg = true; expect(await saveLyrics("s")).toBe(false); expect(d()).toMatchObject({ text: "Neu", error: "offline" })
  server.weg = false; await loadLyrics("p", "anderer"); await loadLyrics("p", "s"); expect(d().text).toBe("Neu"); expect(await saveLyrics("s")).toBe(true)
  Object.assign(server, { version: 9, text: "Später" }); await loadLyrics("p", "s"); expect(d()).toMatchObject({ text: "Später", version: 9 })
  useLyrics.setState({ songs: {} }); server.weg = true; await loadLyrics("p", "s"); expect(d().status).toBe("failed"); expect(await saveLyrics("s")).toBe(false)
  server.weg = false; await loadLyrics("p", "s"); expect(d()).toMatchObject({ status: "ready", error: null })
})
it("zurückholen speichert erst das Getippte", async () => {
  editLyrics("s", "Getippt"); expect(await restoreLyrics("s", "Eins")).toBe(true); expect([server.puts.map((p) => p[0]), server.version, d().text]).toEqual([["Getippt", "Eins"], 3, "Eins"])
})
it("bestellt wird die gespeicherte Version, sonst keine", async () => {
  editLyrics("s", "[Verse]\nHallo\n"); expect(await readyToSing("s", "Rock\nLyrics:\n[Verse]\nHallo")).toBe(true)
  expect(["Rock\nLyrics:\n[Verse]\nHallo", "Rock\nLyrics:\n[Verse]\nHallo du", "Rock"].map((p) => sungVersion("s", p))).toEqual([2, null, null])
  Object.assign(server, { version: 5, text: "Fremd" }); editLyrics("s", "Neu"); expect([await readyToSing("s", "Rock"), await readyToSing("s", "Lyrics:\nNeu")]).toEqual([true, false])
  expect(await lyricsToExport("p", "s")).toEqual({ version: 5, text: "Fremd" })
})
