import { describe, expect, it } from "vitest"
import { createFft } from "./fft"
import { alignedFeatures, featuresOf, reduce } from "./soundFeatures"
import { rhythmScore, toneScore } from "./similarity"

const RATE = 16_000
const LÄNGE = 16
const würfel = (start: number) => () => (start = (start * 16807) % 2147483647) / 2147483647

/** Dreiklänge an unregelmäßigen Stellen, `farbe` sind die Stärken der Obertöne */
function stück({ hoch = 0, spät = 0, farbe = [1, 0.5, 0.25], lied = 7, rate = RATE, laut = 0.2 } = {}): Float32Array {
  const out = new Float32Array(rate * LÄNGE), zufall = würfel(lied)
  for (let i = 0; i < 20; i++) zufall()
  for (let zeit = 0.3; zeit < LÄNGE - 1;) {
    const grund = 48 + Math.floor(zufall() * 12), dauer = 0.2 + Math.floor(zufall() * 5) * 0.13
    const von = Math.round((zeit + spät) * rate)
    for (const ton of [0, 4, 7]) farbe.forEach((stark, o) => {
      const w = (2 * Math.PI * (o + 1) * 440 * 2 ** ((grund + ton + hoch - 69) / 12)) / rate
      for (let i = Math.max(0, -von); i < dauer * rate && von + i < out.length; i++) out[von + i] += laut * stark * Math.exp((-4 * i) / rate) * Math.sin(w * i)
    })
    zeit += dauer
  }
  return out
}
const rauschen = () => { const zufall = würfel(99); return Float32Array.from({ length: RATE * LÄNGE }, () => zufall() - 0.5) }
const paar = (a: Float32Array, b: Float32Array, spät = 0) => alignedFeatures(a, b, RATE, spät)

describe("Fourier und Merkmale", () => {
  it("die Transformation findet eine Schwingung an ihrer Stelle", () => {
    const re = Float64Array.from({ length: 64 }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / 64)), im = new Float64Array(64)
    createFft(64)(re, im)
    re.forEach((v, i) => expect(v).toBeCloseTo(i === 5 || i === 59 ? 32 : 0, 9))
  })
  it.each([16_000, 44_100, 48_000])("ein A bleibt bei %s Hz ein A, auch im zweiten Schritt eines Paars", (rate) => {
    const { frames, chroma } = featuresOf(reduce(Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate)), rate))
    expect(frames).toBeGreaterThan(20)
    for (let f = 0; f < frames; f++) expect(chroma[f * 12 + 9]).toBeGreaterThan(0.95)
  })
  it("Höhen oberhalb der halben Rate kommen nicht als Töne zurück", () => {
    const hoch = Float32Array.from({ length: 48_000 }, (_, i) => Math.sin((2 * Math.PI * 23_000 * i) / 48_000))
    expect(Math.max(...reduce(hoch, 48_000).sound.subarray(100, 23_000))).toBeLessThan(0.01)
  })
})

describe("Töne", () => {
  it("dasselbe ergibt 100, anderer Klang und andere Lautstärke bleiben nah daran", () => {
    expect(toneScore(...paar(stück(), stück())).value).toBeCloseTo(100, 3)
    const { value, chance } = toneScore(...paar(stück(), stück({ farbe: [0.6, 0.8, 0.1, 0.3], laut: 0.03 })))
    expect(value).toBeGreaterThan(88)
    expect(value - chance).toBeGreaterThan(25)
  })
  it("einen Halbton höher oder ein fremdes Stück liegt nicht über dem Zufall", () => {
    for (const andere of [stück({ hoch: 1 }), stück({ lied: 4711 })]) {
      const { value, chance } = toneScore(...paar(stück(), andere))
      expect(value).toBeLessThan(chance + 12)
    }
  })
  it("eine Oktave höher bleiben die Töne dieselben", () => {
    expect(toneScore(...paar(stück(), stück({ hoch: 12 }))).value).toBeGreaterThan(90)
  })
  it.each([0.31, -0.12])("%s s Versatz kostet nichts, wenn er ausgeglichen ist", (spät) => {
    const [mit, ohne] = [spät, 0].map((s) => toneScore(...paar(stück(), stück({ spät }), s)).value)
    expect(mit).toBeGreaterThan(98)
    expect(ohne).toBeLessThan(mit - 8)
  })
  it("Rauschen ist so gut wie sein Zufallswert, Stille ergibt 0", () => {
    const { value, chance } = toneScore(...paar(stück(), rauschen()))
    expect(Math.abs(value - chance)).toBeLessThan(3)
    expect(toneScore(...paar(stück(), new Float32Array(RATE * LÄNGE)))).toEqual({ value: 0, chance: 0 })
    expect(toneScore(...paar(new Float32Array(0), stück()))).toEqual({ value: 0, chance: 0 })
  })
})

describe("Rhythmus", () => {
  it("dasselbe ergibt 100, ein anderer Klang und andere Töne im selben Takt bleiben weit über dem Zufall", () => {
    expect(rhythmScore(...paar(stück(), stück())).value).toBeCloseTo(100, 3)
    for (const andere of [stück({ farbe: [0.6, 0.8, 0.1, 0.3], laut: 0.03 }), stück({ hoch: 1 })]) {
      const { value, chance } = rhythmScore(...paar(stück(), andere))
      expect(value).toBeGreaterThan(75)
      expect(chance).toBeLessThan(25)
    }
  })
  it("Versatz zählt erst, wenn er nicht ausgeglichen ist", () => {
    const [mit, ohne] = [0.31, 0].map((s) => rhythmScore(...paar(stück(), stück({ spät: 0.31 }), s)).value)
    expect(mit).toBeGreaterThan(90)
    expect(ohne).toBeLessThan(40)
  })
  it("ein fremdes Stück und Rauschen liegen beim Zufall, Stille ergibt 0", () => {
    for (const andere of [stück({ lied: 4711 }), rauschen()]) {
      const { value, chance } = rhythmScore(...paar(stück(), andere))
      expect(value).toBeLessThan(chance + 20)
    }
    expect(rhythmScore(...paar(stück(), new Float32Array(RATE * LÄNGE)))).toEqual({ value: 0, chance: 0 })
    expect(rhythmScore(...paar(new Float32Array(0), stück()))).toEqual({ value: 0, chance: 0 })
  })
})
