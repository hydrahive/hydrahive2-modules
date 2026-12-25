import { describe, expect, it } from "vitest"
import { AudioBuffer } from "./buffer"
import { OfflineAudioContext } from "./context"
import { ChannelMergerNode, ConstantSourceNode, DelayNode, GainNode, StereoPannerNode } from "./nodes"

const RATE = 48000

/** Ein einzelner Wert 1 an dieser Stelle */
function click(ctx: OfflineAudioContext, at = 0): ConstantSourceNode {
  const node = new ConstantSourceNode(ctx)
  node.start(at / RATE)
  node.stop((at + 1) / RATE)
  return node
}
/** Stellen und Werte, an denen etwas klingt */
const hits = (side: Float32Array) => [...side].flatMap((v, i) => (Math.abs(v) > 1e-6 ? [[i, Math.round(v * 1e4) / 1e4]] : []))

describe("Verzögerung", () => {
  it("ganze Werte genau, auch unter einem Block, halbe zwischen zwei Werten", async () => {
    for (const [delay, wanted] of [[0, [[5, 1]]], [7, [[12, 1]]], [300, [[305, 1]]], [10.5, [[15, 0.5], [16, 0.5]]]] as const) {
      const ctx = new OfflineAudioContext(1, 512, RATE)
      click(ctx, 5).connect(new DelayNode(ctx, { delayTime: delay / RATE })).connect(ctx.destination)
      expect(hits((await ctx.startRendering()).getChannelData(0))).toEqual(wanted)
    }
  })

  it("bis zur längsten Zeit, danach ist der Knoten wieder still", async () => {
    const ctx = new OfflineAudioContext(1, 2048, RATE), max = 1000 / RATE
    click(ctx, 3).connect(new DelayNode(ctx, { delayTime: 1, maxDelayTime: max })).connect(ctx.destination)
    expect(hits((await ctx.startRendering()).getChannelData(0))).toEqual([[1003, 1]])
  })
})

describe("Verzögerung beim Wechsel zwischen mono und stereo", () => {
  it("der Rest klingt aus, danach ist der Knoten wieder mono", async () => {
    const ctx = new OfflineAudioContext(2, 4096, RATE), wait = new DelayNode(ctx, { delayTime: 600 / RATE, maxDelayTime: 1000 / RATE })
    const both = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
    click(ctx, 10).connect(both, 0, 1)
    both.connect(wait).connect(new StereoPannerNode(ctx)).connect(ctx.destination)
    const held = ctx.suspend(256 / RATE).then(() => {
      both.disconnect(wait)
      click(ctx, 3000).connect(wait)
      return ctx.resume()
    })
    const out = await ctx.startRendering()
    await held
    expect([0, 1].map((c) => hits(out.getChannelData(c)))).toEqual([[[3600, 0.7071]], [[610, 1], [3600, 0.7071]]])
  })
})

describe("Schleifen", () => {
  /** Klick → Summe → Verzögerung → Rückweg → Summe, gehört wird die Verzögerung */
  async function echo(delay: number): Promise<number[][]> {
    const ctx = new OfflineAudioContext(1, 1200, RATE)
    const sum = new GainNode(ctx), wait = new DelayNode(ctx, { delayTime: delay / RATE }), back = new GainNode(ctx, { gain: 0.5 })
    click(ctx).connect(sum)
    sum.connect(wait).connect(back).connect(sum)
    wait.connect(ctx.destination)
    return hits((await ctx.startRendering()).getChannelData(0))
  }

  it("jeder Umlauf dauert einen Block länger als eingestellt", async () => {
    expect(await echo(200)).toEqual([[200, 1], [528, 0.5], [856, 0.25], [1184, 0.125]])
  })

  it("ein Knoten an sich selbst rechnet mit seinem vorigen Block", async () => {
    const ctx = new OfflineAudioContext(1, 400, RATE), gain = new GainNode(ctx, { gain: 0.5 })
    click(ctx).connect(gain)
    gain.connect(gain)
    gain.connect(ctx.destination)
    expect(hits((await ctx.startRendering()).getChannelData(0))).toEqual([[0, 0.5], [128, 0.25], [256, 0.125], [384, 0.0625]])
  })
})

describe("Verbindungen", () => {
  it("doppelt verbunden zählt einmal, getrennt klingt nichts", async () => {
    const ctx = new OfflineAudioContext(1, 1, RATE), one = click(ctx), two = click(ctx), gain = new GainNode(ctx)
    one.connect(gain)
    one.connect(gain)
    two.connect(gain)
    two.disconnect(gain)
    gain.connect(ctx.destination)
    expect(() => two.disconnect(gain)).toThrow(DOMException)
    expect(() => one.connect(gain, 0, 1)).toThrow(DOMException)
    expect(() => one.connect(new GainNode(new OfflineAudioContext(1, 1, RATE)))).toThrow(DOMException)
    expect((await ctx.startRendering()).getChannelData(0)[0]).toBe(1)
  })

  it("trennt auch einen Regler wieder ab", async () => {
    const ctx = new OfflineAudioContext(1, 1, RATE), gain = new GainNode(ctx), mod = click(ctx)
    mod.connect(gain.gain)
    mod.disconnect(gain.gain)
    click(ctx).connect(gain).connect(ctx.destination)
    expect((await ctx.startRendering()).getChannelData(0)[0]).toBe(1)
  })
})

describe("Kontext", () => {
  it("hält am nächsten Blockanfang, dort lässt sich umbauen", async () => {
    const ctx = new OfflineAudioContext(1, 512, RATE), source = new ConstantSourceNode(ctx), gain = new GainNode(ctx)
    source.start()
    source.connect(gain).connect(ctx.destination)
    const held = ctx.suspend(200 / RATE).then(() => {
      expect([ctx.currentFrame, ctx.state]).toEqual([256, "suspended"])
      gain.gain.value = 0.25
      return ctx.resume()
    })
    const out = (await ctx.startRendering()).getChannelData(0)
    await held
    expect([out[255], out[256], ctx.state]).toEqual([1, 0.25, "closed"])
  })

  it("lehnt unmögliche Halte, zweites Rechnen und Weiter ohne Halt ab", async () => {
    const ctx = new OfflineAudioContext({ length: 300, sampleRate: RATE })
    await expect(ctx.suspend(1)).rejects.toThrow(DOMException)
    await expect(ctx.suspend(-1)).rejects.toThrow(DOMException)
    await expect(ctx.resume()).rejects.toThrow(DOMException)
    expect((await ctx.startRendering()).length).toBe(300)
    await expect(ctx.startRendering()).rejects.toThrow(DOMException)
  })

  it("Puffer: Kopieren mit Versatz, was übersteht fällt weg", () => {
    const buffer = new AudioBuffer({ length: 4, sampleRate: RATE, numberOfChannels: 2 }), part = new Float32Array(2)
    buffer.copyToChannel(Float32Array.of(1, 2, 3), 1, 2)
    buffer.copyFromChannel(part, 1, 2)
    expect([[...buffer.getChannelData(1)], [...part], buffer.duration]).toEqual([[0, 0, 1, 2], [1, 2], 4 / RATE])
    expect(() => buffer.getChannelData(2)).toThrow(DOMException)
  })
})
