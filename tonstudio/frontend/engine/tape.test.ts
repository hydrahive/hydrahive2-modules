import { describe, expect, it, vi } from "vitest"
import source from "./capture.worklet.js?raw"
import { Tape, type CaptureBlock } from "./tape"

const RATE = 48000
/** Der echte Worklet in einer nachgebauten Umgebung. `stempel` setzt die Zeit des Blocks, `wert` füllt ihn. */
function worklet(channels = 1) {
  const blocks: (CaptureBlock | null)[] = []
  const scope = { currentFrame: 0 }
  let made: new (o: unknown) => { process(i: Float32Array[][]): boolean; port: { onmessage(): void } }
  class Base { port = { postMessage: (b: CaptureBlock | null) => blocks.push(b), onmessage: () => undefined } }
  new Function("scope", "sampleRate", "AudioWorkletProcessor", "registerProcessor", source.replaceAll("currentFrame,", "").replaceAll("= currentFrame", "= scope.currentFrame"))(
    scope, RATE, Base, (_: string, c: typeof made) => { made = c })
  const node = new made!({ processorOptions: { channels } })
  return {
    blocks: () => blocks.filter((b) => b !== null),
    block(stempel: number, wert: number | null) {
      scope.currentFrame = stempel
      return node.process([wert === null ? [] : Array.from({ length: channels }, () => new Float32Array(128).fill(wert))])
    },
    ende() { node.port.onmessage(); return blocks[blocks.length - 1] },
  }
}
const zahl = (tape: Tape, i: number) => { const b = tape.read(i, 1); return ((b[0] | (b[1] << 8) | (b[2] << 16)) << 8 >> 8) / 2 ** 23 }
const band = (w: ReturnType<typeof worklet>, channels = 1) => { const t = new Tape(RATE, channels, 1e7); w.blocks().forEach((b) => t.append(b)); return t }

describe("Worklet und Band", () => {
  it("nummeriert Stücke lückenlos, nennt Zeit und Spitze und gibt am Ende den Rest ab", () => {
    const w = worklet()
    for (let i = 0; i < 40; i++) w.block(1280 + i * 128, i === 20 ? -0.75 : 0.25)
    expect(w.ende()).toBeNull()
    expect(w.block(0, 1)).toBe(false)
    const b = w.blocks()
    expect(b.map((x) => [x.n, x.frame, x.sides[0].length, x.peak])).toEqual([[0, 1280, 2048, 0.25], [1, 3328, 2048, 0.75], [2, 5376, 1024, 0.25]])
    const t = band(w)
    expect([t.startFrame, t.frames, t.gaps]).toEqual([1280, 40 * 128, []])
  })
  it("füllt fehlende Blöcke mit Stille: Danach liegt alles, wo es hingehört", () => {
    const w = worklet()
    for (let i = 0; i < 60; i++) if (i < 21 || i > 25) w.block(i * 128, (i + 1) / 100)
    w.ende()
    const t = band(w)
    expect(t.gaps).toEqual([{ from: 21 * 128, frames: 5 * 128 }])
    expect(t.frames).toBe(60 * 128)
    for (const i of [0, 20, 21, 25, 26, 59]) expect(zahl(t, i * 128 + 5)).toBeCloseTo(i > 20 && i < 26 ? 0 : (i + 1) / 100, 5)
  })
  it.each([[-128, 30], [128, 30], [-128, 0]])("fällt nicht auf einen einzelnen falschen Zeitstempel herein (%i bei Block %i)", (um, wo) => {
    const w = worklet()
    for (let i = 0; i < 60; i++) w.block(1280 + i * 128 + (i === wo ? um : 0), 0.5)
    w.ende()
    const t = band(w)
    expect(t.gaps).toEqual([])
    expect(t.startFrame! + t.frames).toBe(1280 + 60 * 128)
  })
  it("meldet Nullen nach einem verspäteten Block als Loch, sonst nicht", () => {
    const uhr = vi.spyOn(Date, "now")
    const lauf = (zuSpaet: number, schub = 1) => {
      const w = worklet()
      for (let i = 0; i < 100; i++) {
        uhr.mockReturnValue(1000 + Math.floor(i / schub) * schub * 2.667 + (i >= 50 && i < 55 ? zuSpaet : 0))
        w.block(i * 128, i >= 60 && i < 70 ? 0 : 0.1)
      }
      w.ende()
      return band(w).gaps
    }
    expect(lauf(100)).toEqual([{ from: 60 * 128, frames: 1280 }])
    expect(lauf(0)).toEqual([])
    // Großer Puffer der Ausgabe: 43 ms Pause nach je 16 Blöcken sind hier normal
    expect(lauf(0, 16)).toEqual([])
    uhr.mockRestore()
  })
  it("ohne Eingang bleibt es still, die Zeit läuft weiter", () => {
    const w = worklet(2)
    for (let i = 0; i < 32; i++) w.block(i * 128, i < 16 ? 0.5 : null)
    w.ende()
    const t = band(w, 2)
    expect([t.frames, t.gaps, t.read(0, 1).length]).toEqual([32 * 128, [], 6])
    expect(t.read(16 * 128, 128).every((v) => v === 0)).toBe(true)
  })
})

describe("Band", () => {
  const stueck = (n: number, frame: number, length: number, wert = 0.5): CaptureBlock => ({ n, frame, sides: [new Float32Array(length).fill(wert)], peak: wert, holes: [] })
  it("ist bei der Grenze voll und behält alles bis dahin", () => {
    const t = new Tape(RATE, 1, 3000 * 3)
    expect(t.append(stueck(0, 0, 2048))).toBe(true)
    expect(t.append(stueck(1, 2048, 2048))).toBe(false)
    expect([t.full, t.frames, t.append(stueck(2, 4096, 2048))]).toEqual([true, 3000, false])
    expect(zahl(t, 2999)).toBeCloseTo(0.5, 5)
  })
  it("eine Lücke über die Grenze hinaus füllt nur bis zur Grenze und kostet keinen Speicher", () => {
    const t = new Tape(RATE, 1, 3e6)
    t.append(stueck(0, 0, 128))
    const vorher = t.bytes
    expect(t.append(stueck(1, 1e9, 128))).toBe(false)
    expect([t.frames, t.bytes]).toEqual([1e6, vorher])
  })
  it("liest über Seitengrenzen und schneidet am Rand ab", () => {
    const t = new Tape(RATE, 1, 1e7), rampe = Float32Array.from({ length: 2 ** 18 + 1000 }, (_, i) => (i % 1000) / 1000)
    t.append({ n: 0, frame: 7, sides: [rampe], peak: 1, holes: [] })
    for (const i of [0, 2 ** 18 - 1, 2 ** 18, 2 ** 18 + 999]) expect(zahl(t, i)).toBeCloseTo(rampe[i], 5)
    expect(t.read(2 ** 18 - 10, 20)).toEqual(t.read(0, t.frames).slice((2 ** 18 - 10) * 3, (2 ** 18 + 10) * 3))
    expect([t.read(-5, 10).length, t.read(t.frames - 5, 10).length, t.read(t.frames + 5, 10).length]).toEqual([15, 15, 0])
  })
  it("gibt der Browser keinen Speicher mehr her, endet es wie bei der Grenze", () => {
    const t = new Tape(RATE, 1, 1e7)
    t.append(stueck(0, 0, 2 ** 18))
    const echt = globalThis.Uint8Array
    vi.stubGlobal("Uint8Array", class extends echt { constructor(n: number) { if (n === 2 ** 18 * 3) throw new RangeError("voll"); super(n) } })
    expect(t.append(stueck(1, 2 ** 18, 128))).toBe(false)
    vi.unstubAllGlobals()
    expect([t.full, t.frames]).toEqual([true, 2 ** 18])
  })
  it("10 Minuten mono bei 48 kHz brauchen 83 MB", () => {
    const t = new Tape(RATE, 1), leer = new Float32Array(48000)
    for (let i = 0; i < 600; i++) t.append({ n: i, frame: i * 48000, sides: [leer], peak: 0, holes: [] })
    expect([t.full, t.frames, Math.round(t.bytes / 2 ** 20)]).toEqual([false, 28_800_000, 83])
  })
})
