// Der Spieler legt erst beim Play etwas an, folgt dem offenen Song und räumt beim Schließen auf.
import { beforeEach, describe, expect, it, vi } from "vitest"

const fake = vi.hoisted(() => ({
  log: [] as string[], loadBank: null as unknown as (id: string) => Promise<unknown>,
  loop: null as unknown, open: [] as ((ok: boolean) => void)[], hold: false, listener: (_: unknown) => undefined as void, songError: null as unknown,
  load: vi.fn(), banks: vi.fn(),
}))
vi.mock("@/shared/api-client", () => ({ api: { get: fake.banks } }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../engine/soundfont", () => ({ loadSoundfont: fake.load }))
vi.mock("../engine/engine", () => ({
  createEngine: (_: unknown, loadBank: typeof fake.loadBank) => {
    fake.log.push("motor")
    fake.loadBank = loadBank
    const engine = {
      dispose: async () => { fake.log.push("motor weg") },
      noteOn: (id: string, pitch: number, velocity: number) => { fake.log.push(`an ${id} ${pitch} ${velocity}`) },
      noteOff: (id: string, pitch: number, time: number) => { if (time > 0.1) fake.log.push(`aus ${id} ${pitch}`) },
    }
    return new Promise((done, no) => {
      const finish = (ok: boolean) => (ok ? done(engine) : no(Object.assign(new Error("gesperrt"), { code: "audio_blocked" })))
      if (fake.hold) fake.open.push(finish)
      else finish(true)
    })
  },
}))
vi.mock("../engine/transport", () => ({
  Transport: class {
    at = 0
    id = ""
    subscribe(l: typeof fake.listener) { fake.listener = l }
    setSong(s: { id: string; title: string }) {
      if (fake.songError) throw fake.songError
      if (this.id && this.id !== s.id) this.at = 0
      this.id = s.id
      fake.log.push(`song ${s.id} ${s.title}`)
    }
    async loaded() {}
    audition(_: string, pitches: number[]) { return pitches }
    setLoop(l: unknown) { fake.loop = l; if (l) fake.log.push("loop") }
    setClick() {}
    setFrozen() {}
    setOpenEnd() {}
    seek(t: number) { this.at = t; fake.log.push(`seek ${t}`) }
    async play() { fake.log.push("play"); fake.listener({ type: "state", state: "playing" }) }
    stop() { fake.listener({ type: "state", state: "stopped" }) }
    panic() { fake.log.push("panik") }
    position() { return this.at }
    dispose() { fake.log.push("transport weg") }
  },
}))

import type { Song } from "../types"
import { audition, bankLoader, close, play, playedPosition, position, seek, seekSounding, setLoop, setSuggestion, soundingTick, stop, toggle, usePlayer } from "./player"
import { useSounds } from "./soundStore"
import { placesOf, type ArrangementProposal } from "../edit/arrangement"
import { useStudio } from "./store"

const lied = (id: string, title = "A", soundfont = "builtin") => ({
  id, title, version: 1,
  tracks: [{ kind: "midi", instrument: { soundfont }, parts: [{ tick_start: 0, length: 1920 }] }],
}) as unknown as Song
const zeige = (song: Song | null, projectId = "p1") => useStudio.setState({ song, projectId, status: "saved" })
const p = () => usePlayer.getState()
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

beforeEach(async () => {
  vi.stubGlobal("AudioContext", class { currentTime = 0; async resume() {} async close() { fake.log.push("kontext zu") } })
  zeige(null)
  close()
  await flush()
  Object.assign(fake, { log: [], open: [], hold: false, songError: null })
  fake.load.mockReset()
  fake.banks.mockReset()
  useSounds.setState({ projectId: "", banks: null })
  zeige(lied("s1"))
})

describe("Spieler", () => {
  it("legt vor dem ersten Play nichts an und übernimmt dann Position und Loop", async () => {
    seek(960)
    setLoop({ from: 0, to: 1920 })
    zeige(lied("s1", "B"))
    expect([fake.log, position()]).toEqual([[], 960])
    await play()
    expect(fake.log).toEqual(["motor", "song s1 B", "loop", "seek 960", "play"])
    expect(p()).toMatchObject({ state: "playing", ready: true, loading: false, error: null })
  })
  it("ein vorgeschlagener Ablauf: Stellen gelten weiter im Song, der Loop ruht, danach ist alles wie vorher", async () => {
    // Zwei Takte, im Ablauf erst der zweite, dann zweimal der erste
    const zwei = { ...lied("s1"), tracks: [{ kind: "midi", instrument: { soundfont: "builtin" }, parts: [{ tick_start: 0, length: 3840 }] }] } as unknown as Song
    const lang = { ...zwei, title: "Ablauf", tracks: [{ ...zwei.tracks[0], parts: [{ tick_start: 0, length: 5760 }] }] } as unknown as Song
    const ablauf = placesOf({ order: ["b", "a", "a"], sections: [{ id: "a", name: "", tick_start: 0, tick_end: 1920 }, { id: "b", name: "", tick_start: 1920, tick_end: 3840 }] } as unknown as ArrangementProposal)
    zeige(zwei); setLoop({ from: 0, to: 960 }); await play(); seek(100); fake.log.length = 0
    setSuggestion(() => lang, ablauf)
    expect([fake.log[0], fake.loop, usePlayer.getState().loop, position(), soundingTick()]).toEqual(["song s1 Ablauf", null, { from: 0, to: 960 }, 100, 2020])
    seekSounding(5000); expect([position(), playedPosition()]).toEqual([1160, 100])          // der Sprung wartet noch
    seek(2000); expect([soundingTick(), position()]).toEqual([80, 2000])
    seek(200); expect(soundingTick()).toBe(2120)
    setLoop({ from: 0, to: 480 }); expect(fake.loop).toBeNull()
    setSuggestion(null); expect([position(), soundingTick(), fake.loop, fake.log.includes("song s1 A")]).toEqual([200, 200, { from: 0, to: 480 }, true])
    setSuggestion(() => lang, ablauf); zeige(lied("s2")); expect([position(), soundingTick()]).toEqual([0, 0]); seek(300); expect(soundingTick()).toBe(300)
  })
  it("springt nicht über das Songende hinaus", () => {
    seek(99999)
    expect(position()).toBe(1920)
    seek(-5)
    expect(position()).toBe(0)
  })
  it("gibt Änderungen weiter, ein anderer Song beginnt still bei 0 und ohne Loop, mit demselben Motor", async () => {
    await play()
    seek(480)
    setLoop({ from: 0, to: 960 })
    zeige(lied("s1", "B"))
    expect(position()).toBe(480)
    zeige(lied("s2"))
    expect(p()).toMatchObject({ state: "stopped", loop: null })
    expect(position()).toBe(0)
    await play()
    expect(fake.log.filter((x) => x === "motor")).toHaveLength(1)
  })
  it("schnelle Sprünge im Lauf: der erste sofort, danach nur der letzte, die Position stimmt trotzdem", async () => {
    await play()
    vi.useFakeTimers()
    fake.log.length = 0
    for (const t of [100, 200, 300, 400]) seek(t)
    expect([fake.log, position()]).toEqual([["seek 100"], 400])
    vi.advanceTimersByTime(150)
    expect(fake.log).toEqual(["seek 100", "seek 400"])
    seek(500)
    stop()
    expect([fake.log.at(-1), position()]).toEqual(["seek 500", 500])
    vi.advanceTimersByTime(1000)
    expect(fake.log).toHaveLength(3)
    await play()
    for (const t of [600, 700]) seek(t)
    zeige(lied("s2"))
    vi.advanceTimersByTime(1000)
    expect(position()).toBe(0)
    vi.useRealTimers()
  })
  it("Song zu oder anderes Projekt: alles freigegeben", async () => {
    await play()
    zeige(lied("s2"), "p2")
    await flush()
    expect(fake.log.slice(-3)).toEqual(["transport weg", "motor weg", "kontext zu"])
    await play()
    zeige(null, "")
    await flush()
    expect(fake.log.slice(-3)).toEqual(["transport weg", "motor weg", "kontext zu"])
    expect(p()).toMatchObject({ state: "stopped", ready: false })
  })
  it("scheitert ein Start erst nach dem Stopp, legt das nächste Play einen neuen Motor an", async () => {
    seek(960)
    fake.hold = true
    const first = play()
    stop()
    fake.open[0](false)
    await first
    await flush()
    expect(p()).toMatchObject({ state: "stopped", loading: false, error: null })
    expect(fake.log).toEqual(["motor", "kontext zu"])
    fake.hold = false
    await play()
    expect(fake.log.filter((x) => x === "motor")).toHaveLength(2)
    expect([p().state, p().error, position()]).toEqual(["playing", null, 960])
  })
  it("Stopp und gleich wieder Play beim Laden: Scheitert es, kommt die Meldung", async () => {
    fake.hold = true
    const first = play()
    stop()
    const second = play()
    fake.open[0](false)
    await Promise.all([first, second])
    expect(p()).toMatchObject({ state: "stopped", loading: false, error: { code: "audio_blocked" } })
  })
  it("Vorhören: eigener Klang der Spur, beim Laden nur der letzte Ton, nach dem Schließen keiner", async () => {
    const song = lied("s1")
    Object.assign(song.tracks[0], { id: "a", transpose: 12, velocity_offset: 40 })
    zeige(song)
    fake.hold = true
    const first = audition("a", 60, 100)
    const second = audition("a", 62, 100)
    fake.open[0](true)
    await Promise.all([first, second])
    expect(fake.log.filter((x) => /^(an|aus|play)/.test(x))).toEqual(["an a 74 127", "aus a 74"])
    fake.log.length = 0
    await audition("a", 120, 100)          // mit Transponieren über 127 hinaus
    await audition("fehlt", 60, 100)
    const late = audition("a", 60, 100)
    close()
    await late
    expect(fake.log.filter((x) => /^an/.test(x))).toEqual([])
    expect(p().state).toBe("stopped")
  })
  it("Schließen merkt sich die Stelle", async () => {
    await play()
    seek(700)
    close()
    expect([position(), p().state]).toEqual([700, "stopped"])
  })
  it("Stopp oder Schließen während des Ladens: es spielt nichts los", async () => {
    fake.hold = true
    toggle()
    expect(p().loading).toBe(true)
    toggle()
    expect(p().loading).toBe(false)
    fake.open[0](true)
    await flush()
    expect(fake.log).not.toContain("play")
    close()
    toggle()
    close()
    fake.open[1](true)
    await flush()
    expect(fake.log).not.toContain("play")
    expect(fake.log.filter((x) => x === "motor weg")).toHaveLength(2)
  })
  it("Fehler beim Start: Code steht bereit, der nächste Versuch beginnt frisch", async () => {
    fake.hold = true
    const start = play()
    fake.open[0](false)
    await start
    expect(p()).toMatchObject({ loading: false, state: "stopped", error: { code: "audio_blocked" } })
    fake.hold = false
    await play()
    expect(p()).toMatchObject({ state: "playing", error: null })
  })
  it("ein Song, der sich nicht ausschreiben lässt, stoppt mit Fehler statt die Änderung abzubrechen", async () => {
    await play()
    fake.songError = new Error("zu viele")
    expect(() => zeige(lied("s1", "C"))).not.toThrow()
    expect(p()).toMatchObject({ state: "stopped", error: fake.songError })
  })
  it("eigene Klangbank mit Prüfsumme aus der Liste, eine fehlende ohne", async () => {
    fake.banks.mockResolvedValue([{ id: "x", sha256: "abc" }])
    await play()
    await fake.loadBank("builtin")
    await fake.loadBank("x")
    await fake.loadBank("weg")
    expect(fake.load.mock.calls).toEqual([["builtin"], ["x", { projectId: "p1", sha256: "abc" }], ["weg", undefined]])
    expect(fake.banks).toHaveBeenCalledTimes(1)
  })
  it("ein Export des vorigen Projekts stellt die Liste der Klangbänke nicht zurück", async () => {
    await useStudio.getState().adopt("p2", lied("neu")); useSounds.setState({ projectId: "p2", banks: [{ id: "y", sha256: "neu" }] as never })
    fake.banks.mockResolvedValue([{ id: "x", sha256: "alt" }]); fake.load.mockReset()
    await bankLoader("p1")("x"); expect(fake.load).toHaveBeenLastCalledWith("x", { projectId: "p1", sha256: "alt" })
    expect(useSounds.getState()).toMatchObject({ projectId: "p2", banks: [{ id: "y" }] })
    fake.banks.mockClear(); await bankLoader("p2")("y"); expect(fake.load).toHaveBeenLastCalledWith("y", { projectId: "p2", sha256: "neu" }); expect(fake.banks).not.toHaveBeenCalled()
  })
  it("Fehler einer Klangbank bleibt bei Regler-Zügen stehen und geht mit einem anderen Klang", async () => {
    await play()
    fake.listener({ type: "error", error: "fehlt" })
    zeige(lied("s1", "B"))
    expect(p().error).toBe("fehlt")
    zeige(lied("s1", "B", "andere"))
    expect(p().error).toBeNull()
    stop()
  })
})
