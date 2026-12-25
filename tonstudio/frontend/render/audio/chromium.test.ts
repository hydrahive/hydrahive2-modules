// Vergleich mit Werten, die Chromium 145 für dieselben Aufbauten gerechnet hat
import { describe, expect, it } from "vitest"
import { OfflineAudioContext } from "./context"
import { ChannelMergerNode, ConstantSourceNode, DelayNode, GainNode, StereoPannerNode } from "./nodes"
import type { AudioParam } from "./param"

const RATE = 48000

function constant(ctx: OfflineAudioContext, offset: number): ConstantSourceNode {
  const node = new ConstantSourceNode(ctx, { offset })
  node.start()
  return node
}

async function curve(plan: (param: AudioParam) => void, places: number[]): Promise<number[]> {
  const ctx = new OfflineAudioContext(1, 384, RATE), node = constant(ctx, 0)
  plan(node.offset)
  node.connect(ctx.destination)
  const out = (await ctx.startRendering()).getChannelData(0)
  return places.map((i) => out[i])
}

function same(got: number[], wanted: number[]): void {
  expect(got.length).toBe(wanted.length)
  got.forEach((v, i) => expect(Math.abs(v - wanted[i]), `Wert ${i}: ${v} statt ${wanted[i]}`).toBeLessThan(2e-6 * Math.max(1, Math.abs(wanted[i]))))
}

describe("wie Chromium", () => {
  it("Rampen", async () => {
    same(await curve((p) => p.setValueAtTime(1, 100 / RATE).linearRampToValueAtTime(3, 300 / RATE), [99, 100, 150, 299, 300, 383]),
      [0, 1, 1.499999761581421, 2.989999771118164, 3, 3])
    same(await curve((p) => p.setValueAtTime(1, 0).exponentialRampToValueAtTime(100, 200 / RATE).exponentialRampToValueAtTime(-1, 300 / RATE), [100, 199, 200, 299, 300]),
      [10, 97.72372436523438, 100, 100, -1])
    same(await curve((p) => { p.value = 4; p.linearRampToValueAtTime(0, 128 / RATE) }, [0, 64, 127, 128]), [4, 2, 0.03125, 0])
  })

  it("Annäherungen", async () => {
    same(await curve((p) => p.setValueAtTime(1, 0).setTargetAtTime(0, 50 / RATE, 0.001).setTargetAtTime(1, 250 / RATE, 0.001), [49, 50, 51, 200, 249, 250, 350]),
      [1, 1, 0.9793821573257446, 0.043936923146247864, 0.015830235555768013, 0.01583021879196167, 0.8774566054344177])
  })

  it("Annäherungen, die zwischen zwei Abtastwerten oder nach einer Rampe beginnen", async () => {
    const T = 0.001
    same(await curve((p) => p.setValueAtTime(1, 0).setTargetAtTime(0, 50 / RATE, T).setTargetAtTime(1, 150.4 / RATE, T), [149, 150, 151, 152, 200]),
      [0.1271357238292694, 0.12451446056365967, 0.13538990914821625, 0.15321628749370575, 0.6884856820106506])
    same(await curve((p) => p.setValueAtTime(0, 0).linearRampToValueAtTime(1, 100.4 / RATE).setTargetAtTime(0, 100.4 / RATE, T), [99, 100, 101, 102, 150]),
      [0.9860557913780212, 0.9960159063339233, 0.9836431741714478, 0.9633625745773315, 0.3544013202190399])
    same(await curve((p) => p.setValueAtTime(0, 0).linearRampToValueAtTime(1, 128 / RATE).setTargetAtTime(0, 128 / RATE, T), [127, 128, 129]),
      [0.9921875, 1, 0.9793821573257446])
    same(await curve((p) => p.setValueAtTime(1, 0).setTargetAtTime(0, 50 / RATE, T).setTargetAtTime(1, 256 / RATE, T), [255, 256, 257, 300]),
      [0.01397013384848833, 0.013682126998901367, 0.03401784971356392, 0.6056211590766907])
    same(await curve((p) => p.setValueAtTime(1, 0).setTargetAtTime(0, 50 / RATE, T).setTargetAtTime(0, 150 / RATE, T).linearRampToValueAtTime(3, 250 / RATE), [149, 150, 151, 200, 250]),
      [0.1271357238292694, 0.1271357238292694, 0.15586435794830322, 1.5635675191879272, 3])
  })

  it("Annäherungen rasten am Blockanfang ein", async () => {
    for (const [target, start, tau, settled] of [[0, 1, 0.0002, 128], [0, 1, 0.001, 512], [0, 0.01, 0.001, 384], [1, 0, 0.001, 512], [0.5, 1, 0.002, 1024]]) {
      const ctx = new OfflineAudioContext(1, 2048, RATE), node = constant(ctx, 0)
      node.offset.setValueAtTime(start, 0).setTargetAtTime(target, 0, tau)
      node.connect(ctx.destination)
      expect((await ctx.startRendering()).getChannelData(0).findIndex((v) => v === target)).toBe(settled)
    }
  })

  it("Verzögerung mit Zwischenwerten: gerundet wie dort, abhängig von der längsten Zeit", async () => {
    for (const [max, at, first, second] of [[1, 5, 0.69921875, 0.30078125], [1, 47000, 0.703125, 0.296875], [0.01, 5, 0.70001220703125, 0.29998779296875], [0.01, 47000, 0.699951171875, 0.300048828125]]) {
      const ctx = new OfflineAudioContext(1, 48128, RATE), node = new ConstantSourceNode(ctx)
      node.start(at / RATE)
      node.stop((at + 1) / RATE)
      node.connect(new DelayNode(ctx, { delayTime: 10.3 / RATE, maxDelayTime: max })).connect(ctx.destination)
      const out = (await ctx.startRendering()).getChannelData(0)
      expect([out[at + 10], out[at + 11]]).toEqual([first, second])
    }
  })

  it("Panorama", async () => {
    const wanted: [pan: number, stereo: boolean, left: number, right: number][] = [
      [-0.3, false, 0.8526401519775391, 0.5224985480308533], [-0.3, true, 1.2269952297210693, 0.44550326466560364],
      [0.5, false, 0.3826834261417389, 0.9238795042037964], [0.5, true, 0.7071067690849304, 1.2071068286895752],
    ]
    for (const [pan, stereo, left, right] of wanted) {
      const ctx = new OfflineAudioContext(2, 128, RATE), one = constant(ctx, 1), both = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
      one.connect(both, 0, 0)
      constant(ctx, 0.5).connect(both, 0, 1)
      const node = stereo ? both : one
      node.connect(new StereoPannerNode(ctx, { pan })).connect(ctx.destination)
      const out = await ctx.startRendering()
      same([out.getChannelData(0)[100], out.getChannelData(1)[100]], [left, right])
    }
  })

  it("Rückweg mit einer Verzögerung unter einem Block", async () => {
    const ctx = new OfflineAudioContext(1, 1200, RATE), source = new ConstantSourceNode(ctx)
    source.start()
    source.stop(1 / RATE)
    const sum = new GainNode(ctx), wait = new DelayNode(ctx, { delayTime: 50 / RATE }), back = new GainNode(ctx, { gain: 0.5 })
    source.connect(sum).connect(wait).connect(back).connect(sum)
    wait.connect(ctx.destination)
    const out = (await ctx.startRendering()).getChannelData(0)
    const hits = [...out].flatMap((v, i) => (v ? [[i, v]] : []))
    expect(hits).toEqual([50, 228, 406, 584, 762, 940, 1118].map((i, n) => [i, 0.5 ** n]))
  })
})
