import { afterEach, describe, expect, it, vi } from "vitest"
import { compareSounds } from "./compareSounds"
import { comparisonOf, type Sides } from "./comparison"

const RATE = 16_000
/** Töne im Wechsel, `spät` in Sekunden, `laut` als Faktor */
function klang(spät = 0, laut = 1): Float32Array<ArrayBuffer> {
  const out = new Float32Array(RATE * 8)
  for (let k = 0, zeit = 0.3; zeit < 7.3; k++, zeit += 0.2 + ((k * 7) % 5) * 0.09) {
    const w = (2 * Math.PI * 220 * 2 ** (((k * 5) % 12) / 12)) / RATE, von = Math.round((zeit + spät) * RATE)
    for (let i = 0; i < RATE * 0.25 && von + i < out.length; i++) out[von + i] += 0.3 * laut * Math.exp((-12 * i) / RATE) * Math.sin(w * i)
  }
  return out
}
const puffer = (sides: Sides, sampleRate = RATE) => ({
  numberOfChannels: sides.length, sampleRate, length: sides[0].length, duration: sides[0].length / sampleRate, getChannelData: (c: number) => sides[c],
}) as unknown as AudioBuffer

/** Worker, der erst auf Zuruf antwortet */
function nachbau() {
  const w = { onmessage: null, onerror: null, post: [] as { template: Sides; take: Sides; rate: number }[], terminate: vi.fn(), postMessage(d: never) { this.post.push(d) } }
  return { w, open: () => w as unknown as Worker, antwort: () => (w.onmessage as unknown as (e: object) => void)({ data: comparisonOf(w.post[0].template, w.post[0].take, w.post[0].rate) }) }
}
afterEach(() => { vi.useRealTimers() })

describe("Fassung gegen Vorlage", () => {
  it("misst Versatz, beide Werte und die Lautheit", () => {
    // 0,1 s ist genau ein Schritt der Lautheitsmessung: Beide Seiten zerfallen in dieselben Stücke.
    const o = comparisonOf([klang(), klang()], [klang(0.1, 0.5), klang(0.1, 0.5)], RATE)
    expect(o.sure).toBe(true)
    expect(o.late).toBeCloseTo(0.1, 2)
    expect(Math.min(o.tones.value, o.rhythm.value)).toBeGreaterThan(95)
    expect(o.template.loudness - o.take.loudness).toBeCloseTo(6.02, 1)
    expect(o.template.truePeakDb - o.take.truePeakDb).toBeCloseTo(6.02, 1)
  })
  it("Mono zählt so laut, wie der Kanalzug es wiedergibt: je Seite 3 dB leiser", () => {
    const leiser = klang(0, Math.SQRT1_2), { template, take } = comparisonOf([klang()], [leiser, leiser], RATE)
    expect(template.loudness).toBeCloseTo(take.loudness, 3)
  })
  it("rechnet mit Kopien im Worker und räumt ihn auf", async () => {
    const { w, open, antwort } = nachbau(), a = klang()
    const lauf = compareSounds(puffer([a]), puffer([klang()]), undefined, open)
    expect(w.post[0].template[0]).not.toBe(a)
    antwort()
    expect((await lauf).tones.value).toBeCloseTo(100, 3)
    expect(w.terminate).toHaveBeenCalledOnce()
  })
  it("Abbrechen beendet den Worker sofort, vorher abgebrochen startet er nie", async () => {
    const { w, open } = nachbau(), stop = new AbortController(), auf = vi.fn(open)
    const lauf = compareSounds(puffer([klang()]), puffer([klang()]), stop.signal, auf)
    stop.abort()
    await expect(lauf).rejects.toBe(stop.signal.reason)
    expect(w.terminate).toHaveBeenCalledOnce()
    await expect(compareSounds(puffer([klang()]), puffer([klang()]), stop.signal, auf)).rejects.toBe(stop.signal.reason)
    expect(auf).toHaveBeenCalledOnce()
  })
  it("ein stummer oder kaputter Worker und verschiedene Raten enden mit einem Fehler", async () => {
    vi.useFakeTimers()
    const stumm = nachbau(), lauf = expect(compareSounds(puffer([klang()]), puffer([klang()]), undefined, stumm.open)).rejects.toThrow("timeout")
    await vi.advanceTimersByTimeAsync(80_000)
    await lauf
    const kaputt = nachbau(), zwei = expect(compareSounds(puffer([klang()]), puffer([klang()]), undefined, kaputt.open)).rejects.toThrow("weg")
    ;(kaputt.w.onerror as unknown as (e: object) => void)({ preventDefault() {}, message: "weg" })
    await zwei
    expect(kaputt.w.terminate).toHaveBeenCalledOnce()
    await expect(compareSounds(puffer([klang()]), puffer([klang()], 48_000))).rejects.toThrow("sample rates")
  })
})
