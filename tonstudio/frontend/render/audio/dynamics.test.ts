// Kompressor und Verzerrer gegen Werte, die Chromium 145 für dieselben Aufbauten gerechnet hat
import { describe, expect, it } from "vitest"
import { DynamicsCompressorNode, type CompressorOptions } from "./compressor"
import { OfflineAudioContext } from "./context"
import type { AudioNode } from "./node"
import { ConstantSourceNode } from "./nodes"
import { WaveShaperNode, type Oversample } from "./shaper"
import { heard, RATE, same } from "./testSound"

const RATES: Oversample[] = ["none", "2x", "4x"]

describe("Kompressor", () => {
  const OWN: CompressorOptions = { threshold: -24, knee: 0, ratio: 4, attack: 0.005, release: 0.1 }
  const places = [287, 288, 700, 4000, 4090, 4383, 4384]

  it("leise: nur 6 ms Vorlauf und die Ausgleichsverstärkung, danach klingt der Vorlauf aus", async () => {
    same(await heard(9600, (ctx) => new DynamicsCompressorNode(ctx, OWN), places, { two: true, level: 0.01, end: 4096 }), [
      0, 0, -0.009426940232515335, -0.0047134701162576675, -0.0012321299873292446, 0.00462722172960639, -0.03229416161775589, -0.015887731686234474,
      -0.005569050088524818, 0.011051923036575317, 0.03336580470204353, 0.016549987718462944, 0, 0,
    ])
  })

  it("laut: senkt beide Seiten gleich ab", async () => {
    same(await heard(9600, (ctx) => new DynamicsCompressorNode(ctx, OWN), places, { two: true, end: 4096 }), [
      0, 0, -0.5006370544433594, -0.2503185272216797, -0.05000700429081917, 0.1877996027469635, -0.4557446539402008, -0.22421230375766754,
      -0.07839729636907578, 0.15558147430419922, 0.5475570559501648, 0.2715972661972046, 0, 0,
    ])
  })

  it("mit den üblichen Werten und weichem Knie, mono", async () => {
    same(await heard(9600, (ctx) => new DynamicsCompressorNode(ctx), [288, 1000, 4000, 4383], { end: 4096 }),
      [-0.31397053599357605, -0.2738666534423828, -0.5469627976417542, 0.5766834020614624])
  })

  it("lässt nach und nach los, der Ausgang ist immer stereo", async () => {
    const ctx = new OfflineAudioContext(2, 24000, RATE), source = new ConstantSourceNode(ctx), node = new DynamicsCompressorNode(ctx, { knee: 6 })
    source.offset.setValueAtTime(1, 0).setValueAtTime(0.05, 6000 / RATE)
    source.start()
    source.connect(node).connect(ctx.destination)
    const right = (await ctx.startRendering()).getChannelData(1)
    same([288, 1000, 6287, 6288, 7000, 9000, 15000, 23999].map((i) => right[i]), [
      0.3901751935482025, 0.3972119092941284, 0.43845847249031067, 0.021934567019343376, 0.031984083354473114, 0.0889575406908989, 0.18948569893836975, 0.19980627298355103,
    ])
  })
})

describe("Verzerrer", () => {
  const bent = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh((i / 2048 - 1) * 8))
  const shaper = (curve: ArrayLike<number>, oversample: Oversample) => (ctx: OfflineAudioContext): AudioNode => new WaveShaperNode(ctx, { curve, oversample })

  it("krumme Kurve in allen drei Raten, stereo, mit Ausklang", async () => {
    const wanted = [
      [-0.9571346640586853, -0.6098354458808899, 0.7400481104850769, -0.24972273409366608, 0.5712729692459106, -0.5061044096946716, 0, 0, 0, 0],
      [0.0005900859832763672, 0.00030418112874031067, 0.741436243057251, -0.23745733499526978, 0.5749806761741638, -0.4972646236419678, -0.8986007571220398, -0.23788702487945557, 0.0015590116381645203, 0.0007818143349140882],
      [0, 0, 0.7414205074310303, -0.2374897599220276, 0.5749657154083252, -0.4973214864730835, -0.8980550169944763, -0.23748955130577087, 0.840526819229126, 0.05408136546611786],
    ]
    for (const [n, rate] of RATES.entries()) same(await heard(1792, shaper(bent, rate), [70, 300, 1000, 1100, 1200], { two: true, level: 0.3 }), wanted[n], 2e-6)
  })

  it("gerade Kurve verzögert nur: gar nicht, um 128 und um 192 Werte", async () => {
    for (const [n, rate] of RATES.entries()) {
      const ctx = new OfflineAudioContext(1, 1024, RATE), source = new ConstantSourceNode(ctx)
      source.start(10 / RATE)
      source.stop(11 / RATE)
      source.connect(shaper([-1, 0, 1], rate)(ctx)).connect(ctx.destination)
      const out = (await ctx.startRendering()).getChannelData(0), at = [10, 138, 202][n]
      same([out[at], out[at - 1], out[at + 2]], n === 0 ? [1, 0, 0] : [0.9919571876525879, 0.008036613464355469, -0.008018123917281628])
      // Danach wird es wirklich still.
      expect(out.slice(900).every((v) => v === 0)).toBe(true)
    }
  })

  it("macht die Kurve aus Stille einen Wert, klingt er weiter, ohne Kurve geht alles durch", async () => {
    expect(await heard(1536, shaper([0, 0.5, 1], "none"), [1500])).toEqual([0.5])
    expect(await heard(1536, (ctx) => new WaveShaperNode(ctx, { oversample: "2x" }), [0, 1500])).toEqual([-1, 0])
  })
})
