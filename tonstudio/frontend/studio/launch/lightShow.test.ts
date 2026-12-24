// Zeichnen der Lichteffekte ohne Browser: läuft nur bei Bedarf, achtet auf reduzierte Bewegung, Puls mit der Zeile.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => {
  const h = { now: 1000, frames: [] as (() => void)[], calm: false, saved: {} as Record<string, string> }
  vi.stubGlobal("matchMedia", () => ({ get matches() { return h.calm }, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => h.frames.push(f))
  vi.stubGlobal("performance", { now: () => h.now })
  vi.stubGlobal("localStorage", { getItem: (k: string) => h.saved[k] ?? null, setItem: (k: string, v: string) => { h.saved[k] = v } })
  return h
})
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

vi.mock("../live", async () => ({ useLive: (await import("zustand")).create(() => ({ tracks: {} })) }))

import { useLive } from "../live"
import { usePlayer } from "../player"
import { chooseEffect, lightUp, pulseWith, strike, useLights } from "./lightShow"

const flaechen = () => Array.from({ length: 64 }, () => ({ style: {} as Record<string, string>, dataset: { light: "full" } }))
let pads = flaechen()
const bild = (ms = 16) => { h.now += ms; for (const f of h.frames.splice(0)) f() }
const helle = () => pads.flatMap((p, i) => (Number(p.style.opacity ?? 0) > 0 ? [i] : []))

beforeEach(() => {
  h.now += 10_000; h.calm = false
  bild(); pads = flaechen(); lightUp(pads as unknown as HTMLElement[]); chooseEffect("wave")
  useLive.setState({ tracks: {} }); usePlayer.setState({ state: "stopped", loading: false })
})

describe("lightShow", () => {
  it("Voreinstellung Welle; die Wahl wird gemerkt", () => {
    expect(useLights.getInitialState().effect).toBe("wave")
    chooseEffect("rain"); expect(h.saved["tonstudio-launch-light"]).toBe("rain")
  })
  it("zeichnet, solange etwas leuchtet, danach ruht es und alle Flächen sind durchsichtig", () => {
    expect(h.frames).toHaveLength(0)
    strike(27, "#ff0000"); strike(28, "#ff0000"); expect(h.frames).toHaveLength(1)
    bild(80); expect(helle()).toContain(27); expect(pads[27].style.backgroundColor).toBe("rgb(255 223 223)")
    let bilder = 0
    while (h.frames.length > 0 && bilder < 200) { bild(); bilder++ }
    expect([bilder > 10 && bilder < 65, helle(), h.frames.length]).toEqual([true, [], 0])
  })
  it("Aus, reduzierte Bewegung und kein sichtbares Gerät: Es läuft nichts an", () => {
    chooseEffect("off"); strike(1, null); chooseEffect("wave"); h.calm = true; strike(1, null); h.calm = false
    lightUp([])(); strike(1, null); expect(h.frames).toHaveLength(0)
  })
  it("reduzierte Bewegung oder Aus mitten im Effekt: Das nächste Bild ist dunkel", () => {
    strike(1, null); bild(80); expect(helle().length).toBeGreaterThan(0); h.calm = true; bild(); expect([helle(), h.frames.length]).toEqual([[], 0])
    h.calm = false; h.now += 2000; strike(1, null); bild(80); chooseEffect("off"); bild(); expect([helle(), h.frames.length]).toEqual([[], 0])
  })
  it("Aus und gleich wieder an verkürzt die Pause nicht: Das Pad bleibt eine Sekunde lang dunkel", () => {
    strike(27, null); bild(80); chooseEffect("off"); bild(); chooseEffect("wave")
    strike(27, null); bild(80); expect(helle()).not.toContain(27)
    h.now += 1000; bild(); strike(27, null); bild(80); expect(helle()).toContain(27)
  })
  it("ändert sich ein Pad mitten im Licht, geht es dort aus und kommt erst mit dem nächsten Anschlag wieder", () => {
    strike(27, null); bild(80); expect(helle()).toContain(27)
    pads[27].dataset.light = "none"; bild(); expect(helle()).not.toContain(27)
    pads[27].dataset.light = "full"; bild(); expect(helle()).not.toContain(27); expect(helle()).toContain(28)
    h.now += 2000; bild(); strike(27, null); bild(80); expect(helle()).toContain(27)
  })
  it("Takt-Puls: erst wenn die Zeile wirklich beginnt, und nur einmal", () => {
    usePlayer.setState({ state: "playing" }); useLive.setState({ tracks: { a: { now: "A", next: "B" } } })
    pulseWith("B"); expect(h.frames).toHaveLength(0)
    useLive.setState({ tracks: { a: { now: "B", next: undefined } } }); expect(h.frames).toHaveLength(1)
    bild(100); expect(helle()).toHaveLength(64); bild(1000); expect(h.frames).toHaveLength(0)
    useLive.setState({ tracks: { a: { now: "B", next: "A" } } }); expect(h.frames).toHaveLength(0)
  })
  it("Takt-Puls aus dem Stillstand wartet auf die Wiedergabe; stoppt sie vorher, bleibt er aus", () => {
    const los = () => { usePlayer.setState({ loading: true }); useLive.setState({ tracks: { a: { now: "A", next: undefined } } }); pulseWith("A") }
    los(); usePlayer.setState({ state: "playing", loading: false }); expect(h.frames).toHaveLength(1)
    bild(2000); usePlayer.setState({ state: "stopped" }); los(); usePlayer.setState({ loading: false }); usePlayer.setState({ state: "playing" }); expect(h.frames).toHaveLength(0)
  })
})
