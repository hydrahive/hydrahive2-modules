import { describe, expect, it } from "vitest"
import { OfflineAudioContext } from "./context"
import type { AudioNode } from "./node"
import { ChannelMergerNode, ChannelSplitterNode, ConstantSourceNode, GainNode, StereoPannerNode } from "./nodes"

const RATE = 48000

/** Rechnet das Gebaute, ergibt die Kanäle */
async function render(channels: number, length: number, build: (ctx: OfflineAudioContext) => AudioNode): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext(channels, length, RATE)
  build(ctx).connect(ctx.destination)
  const out = await ctx.startRendering()
  return Array.from({ length: channels }, (_, c) => out.getChannelData(c))
}

function constant(ctx: OfflineAudioContext, offset: number): ConstantSourceNode {
  const node = new ConstantSourceNode(ctx, { offset })
  node.start()
  return node
}

/** Stereo aus zwei festen Werten */
function pair(ctx: OfflineAudioContext, left: number, right: number): AudioNode {
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
  constant(ctx, left).connect(merger, 0, 0)
  constant(ctx, right).connect(merger, 0, 1)
  return merger
}

describe("Kanalregeln", () => {
  it("mono geht auf beide Seiten, stereo wird zur halben Summe", async () => {
    expect((await render(2, 1, (ctx) => constant(ctx, 0.5))).map((s) => s[0])).toEqual([0.5, 0.5])
    expect((await render(1, 1, (ctx) => pair(ctx, 1, 0.5)))[0][0]).toBe(0.75)
  })

  it("mono und stereo am selben Eingang ergeben stereo", async () => {
    const out = await render(2, 1, (ctx) => {
      const sum = new GainNode(ctx)
      constant(ctx, 0.25).connect(sum)
      pair(ctx, 1, 0.5).connect(sum)
      return sum
    })
    expect(out.map((s) => s[0])).toEqual([1.25, 0.75])
  })

  it("fest auf einen Kanal gestellt mischt der Knoten herunter, discrete nimmt nur den ersten", async () => {
    const forced = (how: "speakers" | "discrete") => render(2, 1, (ctx) =>
      pair(ctx, 1, 0.5).connect(new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: how })))
    expect((await forced("speakers")).map((s) => s[0])).toEqual([0.75, 0.75])
    expect((await forced("discrete")).map((s) => s[0])).toEqual([1, 1])
  })

  it("Teiler und Zusammenführung tauschen die Seiten", async () => {
    const out = await render(2, 200, (ctx) => {
      const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 }), merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
      pair(ctx, 1, 0.5).connect(split)
      split.connect(merge, 0, 1)
      split.connect(merge, 1, 0)
      return merge
    })
    expect(out.map((s) => s[199])).toEqual([0.5, 1])
  })
})

describe("Bausteine", () => {
  it("Verstärkung mit Rampe und mit Klang am Regler", async () => {
    const [out] = await render(1, 256, (ctx) => {
      const gain = new GainNode(ctx, { gain: 0 })
      gain.gain.setValueAtTime(0, 0).linearRampToValueAtTime(1, 200 / RATE)
      constant(ctx, 0.5).connect(gain.gain)
      return constant(ctx, 2).connect(gain)
    })
    expect(out[0]).toBe(1)
    expect(out[100]).toBeCloseTo(2, 5)
    expect(out[255]).toBe(3)
  })

  it("ein Klang am Regler wird vorher zu mono", async () => {
    const [out] = await render(1, 1, (ctx) => {
      const gain = new GainNode(ctx, { gain: 0 })
      pair(ctx, 1, 0.5).connect(gain.gain)
      return constant(ctx, 1).connect(gain)
    })
    expect(out[0]).toBe(0.75)
  })

  it("Panorama: mono mit gleicher Leistung, stereo wandert hinüber", async () => {
    const mono = (pan: number) => render(2, 1, (ctx) => constant(ctx, 1).connect(new StereoPannerNode(ctx, { pan })))
    for (const pan of [-1, -0.3, 0, 0.6, 1]) {
      const [l, r] = (await mono(pan)).map((s) => s[0]), x = ((pan + 1) * Math.PI) / 4
      expect(l).toBeCloseTo(Math.cos(x), 6)
      expect(r).toBeCloseTo(Math.sin(x), 6)
    }
    const stereo = async (pan: number) => (await render(2, 1, (ctx) => pair(ctx, 1, 0.5).connect(new StereoPannerNode(ctx, { pan })))).map((s) => s[0])
    expect(await stereo(0)).toEqual([1, 0.5])
    expect((await stereo(-1))[0]).toBeCloseTo(1.5, 6)
    expect((await stereo(1))[1]).toBeCloseTo(1.5, 6)
    expect((await stereo(0.5))[1]).toBeCloseTo(0.5 + Math.SQRT1_2, 6)
  })

  it("die Quelle beginnt und endet auf den Abtastwert genau", async () => {
    const [out] = await render(1, 512, (ctx) => {
      const node = new ConstantSourceNode(ctx)
      node.start(130 / RATE)
      node.stop(300 / RATE)
      expect(() => node.start()).toThrow(DOMException)
      return node
    })
    expect([out[129], out[130], out[299], out[300], out[511]]).toEqual([0, 1, 1, 0, 0])
  })
})
