import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { AnalyserNode } from "./analyser"
import { OfflineAudioContext } from "./context"
import type { PortEvent } from "./messagePort"
import { ChannelMergerNode, ConstantSourceNode, GainNode } from "./nodes"
import { withWebAudio } from "./realm"
import { AudioWorkletNode, type WorkletOptions } from "./worklet"

const RATE = 48000
const file = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** Kontext mit geladenen Prozessoren, darin `work` */
const inside = <T>(channels: number, length: number, work: (ctx: OfflineAudioContext) => Promise<T>, url = "./testProcessors.worklet.js"): Promise<T> =>
  withWebAudio(async () => {
    const ctx = new globalThis.OfflineAudioContext(channels, length, RATE) as unknown as OfflineAudioContext
    await ctx.audioWorklet.addModule(file(url))
    return work(ctx)
  })

function constant(ctx: OfflineAudioContext, offset: number): ConstantSourceNode {
  const node = new ConstantSourceNode(ctx, { offset })
  node.start()
  return node
}
function collect(node: AudioWorkletNode): unknown[] {
  const got: unknown[] = []
  node.port.onmessage = ({ data }: PortEvent) => { got.push(data) }
  return got
}
const TWO: WorkletOptions = { numberOfOutputs: 2, outputChannelCount: [2, 2] }

describe("Prozessor", () => {
  it("rechnet zwei Ausgänge mit Reglern je Wert und je Block", () => inside(2, 384, async (ctx) => {
    const node = new AudioWorkletNode(ctx, "probe", { ...TWO, parameterData: { offset: 0.25 }, processorOptions: { a: [1] } }), got = collect(node)
    const both = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
    constant(ctx, 0.5).connect(node)
    node.parameters.get("gain")!.setValueAtTime(0, 128 / RATE).linearRampToValueAtTime(2, 256 / RATE)
    node.connect(both, 0, 0)
    node.connect(both, 1, 1)
    both.connect(ctx.destination)
    // Die Zusammenführung mischt jeden Ausgang zu mono, also auf die Hälfte. NaN hieße, die Ausgänge waren nicht leer.
    const out = await ctx.startRendering(), [scaled, info] = [0, 1].map((c) => out.getChannelData(c))
    expect([scaled[0], scaled[128], scaled[192], scaled[256], scaled[383]]).toEqual([0.25, 0, 0.25, 0.5, 0.5])
    expect([info[0], info[128], info[256]]).toEqual([0.125, 64.125, 128.125])
    expect(got).toEqual([{ sampleRate: RATE, options: { a: [1] } }, "1,1,1", "1,128,1", "1,1,1"])
  }))

  it("ein unverbundener Eingang ist leer, ein stiller nicht", () => inside(2, 384, async (ctx) => {
    const node = new AudioWorkletNode(ctx, "probe", TWO), got = collect(node), quiet = new GainNode(ctx)
    void ctx.suspend(128 / RATE).then(() => { quiet.connect(node); return ctx.resume() })
    await ctx.startRendering()
    expect(got.slice(1)).toEqual(["0,1,1", "1,1,1"])
  }))

  it("false beendet ihn, danach kommt Stille", () => inside(1, 512, async (ctx) => {
    new AudioWorkletNode(ctx, "short", { numberOfInputs: 0, processorOptions: { blocks: 2, fail: false } }).connect(ctx.destination)
    const out = (await ctx.startRendering()).getChannelData(0)
    expect([out[0], out[255], out[256], out[511]]).toEqual([1, 1, 0, 0])
  }))

  it("wirft er, scheitert der Render, auch wenn ihn niemand hört", async () => {
    for (const heard of [true, false]) {
      await expect(inside(1, 512, (ctx) => {
        const node = new AudioWorkletNode(ctx, "short", { numberOfInputs: 0, processorOptions: { blocks: 1, fail: true } })
        if (heard) node.connect(ctx.destination)
        return ctx.startRendering()
      })).rejects.toThrow("Der Prozessor „short“ ist gescheitert: Absicht")
    }
  })

  it("unbekannte Namen und falsche Angaben fallen beim Anlegen auf", () => inside(1, 1, async (ctx) => {
    expect(() => new AudioWorkletNode(ctx, "gibtsnicht")).toThrow("addModule")
    expect(() => new AudioWorkletNode(ctx, "probe", { numberOfOutputs: 2, outputChannelCount: [2] })).toThrow(DOMException)
    await expect(ctx.audioWorklet.addModule("https://example.org/x.js")).rejects.toThrow("vollem Pfad")
  }))
})

describe("Limiter des Klangmotors", () => {
  it("hält die Obergrenze ein und lässt Leises 5 ms später unverändert", () => inside(2, 9600, async (ctx) => {
    const node = new AudioWorkletNode(ctx, "hh-limiter", { outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit", parameterData: { ceiling: -6, release: 50 } })
    const got = collect(node), source = constant(ctx, 0.25)
    source.offset.setValueAtTime(3, 4800 / RATE)
    source.connect(node).connect(new AnalyserNode(ctx)).connect(ctx.destination)
    const out = await ctx.startRendering(), top = 10 ** (-6 / 20), left = out.getChannelData(0)
    for (const side of [left, out.getChannelData(1)]) expect(side.reduce((a, v) => Math.max(a, Math.abs(v)), 0)).toBeLessThanOrEqual(top)
    expect([left[238], left[239], left[2000]]).toEqual([0, 0.25, 0.25])
    expect(left[9000]).toBeCloseTo(top, 5)
    expect(got.at(-1)).toBeCloseTo(top / 3, 5)
  }, "../../engine/dynamics.worklet.js"))
})
