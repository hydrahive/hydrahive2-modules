import { describe, expect, it } from "vitest"
import { AudioParam } from "./param"
import { BLOCK } from "./timeline"

const RATE = 48000
const clock = () => ({ sampleRate: RATE, currentFrame: 0, get currentTime() { return this.currentFrame / RATE } })

/** Verlauf über so viele Blöcke, `each` läuft vor jedem Block */
function curve(param: AudioParam, at: ReturnType<typeof clock>, blocks: number, each?: (block: number) => void): number[] {
  const all: number[] = []
  for (let b = 0; b < blocks; b++, at.currentFrame += BLOCK) {
    each?.(b)
    const values = param.read()
    all.push(...(values ?? new Array<number>(BLOCK).fill(param.level)))
  }
  return all
}

describe("Regler", () => {
  it("ohne Planung überall derselbe Wert, begrenzt und mit 32 Bit", () => {
    const at = clock(), param = new AudioParam(at, 1, 0.1, { min: 0, max: 1 })
    expect(param.read()).toBeNull()
    expect(param.level).toBe(Math.fround(0.1))
    expect(param.defaultValue).toBe(1)
    param.value = 7
    expect(param.value).toBe(1)
  })

  it("springt genau am Abtastwert, auch mitten im Block", () => {
    const at = clock(), param = new AudioParam(at, 0)
    param.setValueAtTime(2, 200 / RATE).setValueAtTime(3, 300 / RATE)
    const all = curve(param, at, 3)
    expect([all[199], all[200], all[299], all[300], all[383]]).toEqual([0, 2, 2, 3, 3])
    expect(param.value).toBe(3)
  })

  it("gerade Rampe zwischen zwei Ereignissen, danach bleibt das Ziel", () => {
    const at = clock(), param = new AudioParam(at, 0)
    param.setValueAtTime(1, 100 / RATE).linearRampToValueAtTime(3, 300 / RATE)
    const all = curve(param, at, 3)
    for (const i of [100, 150, 200, 299]) expect(all[i]).toBeCloseTo(1 + (2 * (i - 100)) / 200, 5)
    expect(all[99]).toBe(0)
    expect(all.slice(300).every((v) => v === 3)).toBe(true)
  })

  it("eine Rampe ohne Vorgänger beginnt jetzt beim jetzigen Wert", () => {
    const at = clock(), param = new AudioParam(at, 1, 4)
    at.currentFrame = BLOCK
    param.linearRampToValueAtTime(0, (2 * BLOCK) / RATE)
    const all = curve(param, at, 2)
    expect(all[0]).toBe(4)
    expect(all[64]).toBeCloseTo(2, 5)
    expect(all[128]).toBe(0)
  })

  it("exponentielle Rampe, bei wechselndem Vorzeichen bleibt der alte Wert bis zum Ziel", () => {
    const at = clock(), param = new AudioParam(at, 0)
    param.setValueAtTime(1, 0).exponentialRampToValueAtTime(100, 200 / RATE).exponentialRampToValueAtTime(-1, 300 / RATE)
    const all = curve(param, at, 3)
    expect(all[100]).toBeCloseTo(10, 3)
    expect([all[200], all[299], all[300]]).toEqual([100, 100, -1])
    expect(() => param.exponentialRampToValueAtTime(0, 1)).toThrow(RangeError)
  })

  it("Annäherung nach Formel, die nächste beginnt beim zuletzt gerechneten Wert", () => {
    const at = clock(), param = new AudioParam(at, 1), tau = 0.001
    param.setTargetAtTime(0, 50 / RATE, tau)
    param.setTargetAtTime(1, 250 / RATE, tau)
    const all = curve(param, at, 3), low = Math.exp(-199 / RATE / tau)
    expect(all[49]).toBe(1)
    expect(all[200]).toBeCloseTo(Math.exp(-150 / RATE / tau), 5)
    expect(all[250]).toBeCloseTo(low, 5)
    expect(all[350]).toBeCloseTo(1 + (low - 1) * Math.exp(-100 / RATE / tau), 5)
  })

  it("Streichen nimmt auch die Rampe, die erst danach ankommt", () => {
    const at = clock(), param = new AudioParam(at, 0)
    param.setValueAtTime(1, 0).linearRampToValueAtTime(2, 256 / RATE)
    const all = curve(param, at, 2, (b) => { if (b === 1) param.cancelScheduledValues(200 / RATE) })
    expect(all[64]).toBeCloseTo(1.25, 5)
    expect(all.slice(BLOCK).every((v) => v === 1)).toBe(true)
  })

  it("k-rate nimmt für den ganzen Block den Wert am Anfang", () => {
    const at = clock(), param = new AudioParam(at, 0, 0, { perBlock: true })
    param.setValueAtTime(0, 0).linearRampToValueAtTime(256, 256 / RATE)
    const all = curve(param, at, 2)
    expect([all[0], all[127], all[128], all[255]]).toEqual([0, 0, 128, 128])
  })

  it("viele Ereignisse kosten nichts Falsches: Vergangenes fällt weg", () => {
    const at = clock(), param = new AudioParam(at, 0)
    for (let i = 0; i < 500; i++) param.setValueAtTime(i, (i * 40) / RATE)
    const all = curve(param, at, 160)
    expect(all.slice(0, 20000).every((v, i) => v === Math.floor(i / 40))).toBe(true)
  })

  it("lehnt unbrauchbare Zahlen ab", () => {
    const param = new AudioParam(clock(), 0)
    expect(() => { param.value = NaN }).toThrow(TypeError)
    expect(() => param.setValueAtTime(1, -1)).toThrow(RangeError)
    expect(() => param.setTargetAtTime(1, 0, -1)).toThrow(RangeError)
  })
})
