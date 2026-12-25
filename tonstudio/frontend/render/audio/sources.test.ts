// Quellen gegen Werte, die Chromium für dieselben Aufbauten gerechnet hat: der Oszillator mit 145, der Puffer mit 156
import { describe, expect, it } from "vitest"
import { AudioBuffer } from "./buffer"
import { AudioBufferSourceNode, type BufferSourceOptions } from "./bufferSource"
import { OfflineAudioContext } from "./context"
import { ConstantSourceNode } from "./nodes"
import { OscillatorNode, type OscillatorOptions } from "./oscillator"
import { RATE, same } from "./testSound"

describe("Oszillator", () => {
  interface Plan { from?: number; to?: number; plan?: (node: OscillatorNode) => void; length?: number }
  /** Werte an diesen Stellen, `from` und `to` in Abtastwerten */
  async function wave(options: OscillatorOptions, places: number[], { from = 0, to, plan, length = 9600 }: Plan = {}): Promise<number[]> {
    const ctx = new OfflineAudioContext(1, length, RATE), node = new OscillatorNode(ctx, options)
    plan?.(node)
    node.start(from / RATE)
    if (to !== undefined) node.stop(to / RATE)
    node.connect(ctx.destination)
    const out = (await ctx.startRendering()).getChannelData(0)
    return places.map((i) => out[i])
  }

  it("Tonhöhen von 0,8 Hz bis kurz vor die Grenze, auch rückwärts", async () => {
    same(await wave({ frequency: 440 }, [0, 1, 27, 1000, 20000, 47999], { length: RATE }), [0, 0.057564008980989456, 0.9998763799667358, 0.8660250902175903, 0.8660477995872498, -0.05767017975449562], 3e-6)
    same(await wave({ frequency: 0.8 }, [1, 1000, 15000, 47999], { length: RATE }), [0.00010471972927916795, 0.10452846437692642, 1, -0.9510889053344727])
    same(await wave({ frequency: 2.5, detune: 300 }, [1, 1000, 15000, 47999], { length: RATE }), [0.00038916742778383195, 0.37941792607307434, -0.43107035756111145, -0.1691070944070816])
    same(await wave({ frequency: 21000 }, [1, 2, 3, 300]), [0.22116586565971375, -0.40866121649742126, 0.5339416265487671, 0.5779342651367188])
    same(await wave({ frequency: -300 }, [1, 100, 500]), [-0.03925996646285057, 0.7071067690849304, -0.7071070075035095])
  })

  it("Beginn und Ende zwischen zwei Abtastwerten", async () => {
    same(await wave({ frequency: 1000 }, [99, 100, 101, 102, 299, 300, 301, 302], { from: 100.25, to: 300.5 }), [0, 0, 0.0980171412229538, 0.2270761877298355, 0.7730103135108948, 0.8492022156715393, 0, 0])
  })

  it("bewegte Tonhöhe", async () => {
    // Jede Rundung des Reglers zählt sich in der Phase auf, deshalb die größere Grenze.
    const plan = (node: OscillatorNode) => { node.frequency.setValueAtTime(200, 0).linearRampToValueAtTime(4000, 9000 / RATE) }
    same(await wave({ frequency: 200 }, [51, 100, 177, 178, 5000, 9500], { from: 50, plan }), [0.026176944375038147, 0.9812222719192505, -0.6895545721054077, -0.7151481509208679, -0.07297142595052719, 0.7016140222549438], 1e-3)
    const cents = (node: OscillatorNode) => { node.detune.setValueAtTime(0, 0).linearRampToValueAtTime(1200, 9000 / RATE) }
    same(await wave({ frequency: 300 }, [100, 5000, 9500], { plan: cents }), [-0.7176396250724792, 0.6764217019081116, 0.5955445766448975], 1e-3)
  })

  it("kann nur Sinus und sagt das", () => {
    expect(() => new OscillatorNode(new OfflineAudioContext(1, 1, RATE), { type: "square" })).toThrow("nur „sine“, nicht „square“")
  })
})

describe("Ende einer Quelle", () => {
  it("onended kommt genau einmal, zwischen zwei Blöcken und auch vor dem Ende des Renders", async () => {
    const ctx = new OfflineAudioContext(1, 1024, RATE), node = new ConstantSourceNode(ctx), ends: number[] = []
    node.onended = () => { ends.push(ctx.currentFrame) }
    node.start()
    node.stop(700 / RATE)
    node.stop(200 / RATE)
    node.connect(ctx.destination)
    void ctx.suspend(512 / RATE).then(async () => {
      await new Promise((resolve) => { setTimeout(resolve) })
      return ctx.resume()
    })
    const out = (await ctx.startRendering()).getChannelData(0)
    expect([ends, out[199], out[200]]).toEqual([[512], 1, 0])
  })
})

describe("Puffer als Quelle", () => {
  /** Links eine Gerade von 0,001 bis 1, rechts Zacken. Ergibt Werte links und rechts, erste und letzte klingende Stelle, Zahl der `onended`. */
  async function play(options: BufferSourceOptions, go: (node: AudioBufferSourceNode) => void, places: number[], sampleRate = RATE): Promise<number[][]> {
    const ctx = new OfflineAudioContext(2, 4096, RATE), buffer = new AudioBuffer({ length: 1000, sampleRate, numberOfChannels: 2 })
    for (let i = 0; i < 1000; i++) {
      buffer.getChannelData(0)[i] = (i + 1) / 1000
      buffer.getChannelData(1)[i] = ((i * 37) % 101) / 101
    }
    const node = new AudioBufferSourceNode(ctx, { buffer, ...options })
    let ends = 0
    node.onended = () => { ends++ }
    go(node)
    node.connect(ctx.destination)
    const out = await ctx.startRendering(), [left, right] = [0, 1].map((c) => out.getChannelData(c))
    return [places.flatMap((i) => [left[i], right[i]]), [left.findIndex((v) => v !== 0), left.findLastIndex((v) => v !== 0), ends]]
  }
  const at = (frames: number) => frames / RATE
  const cases: [name: string, options: BufferSourceOptions, go: (node: AudioBufferSourceNode) => void, places: number[], wanted: number[], span: number[], rate?: number][] = [
    ["ganz", {}, (n) => n.start(at(100)), [100, 599, 1099, 1100], [0.001, 0, 0.5, 0.801980197429657, 1, 0.9702970385551453, 0, 0], [100, 1099, 1]],
    ["krumme Startzeit", {}, (n) => n.start(at(100.3)), [101, 102, 600, 1100, 1101], [0.0017000000225380063, 0.25643566250801086, 0.0027000000700354576, 0.6227722764015198, 0.5006999969482422, 0.3584158420562744, 1.0006999969482422, 1.2267327308654785, 0, 0], [101, 1100, 1]],
    ["Ausschnitt", {}, (n) => n.start(0, at(200), at(300)), [0, 150, 299, 300], [0.20100000500679016, 0.2673267424106598, 0.35100001096725464, 0.21782177686691284, 0.5, 0.801980197429657, 0, 0], [0, 299, 1]],
    ["halbes Tempo", { playbackRate: 0.5 }, (n) => n.start(at(10), at(100.5), at(200)), [10, 11, 300, 409, 410], [0.101500004529953, 0.31683167815208435, 0.10199999809265137, 0, 0.24650000035762787, 0.43564358353614807, 0.3009999990463257, 0.9009901285171509, 0, 0], [10, 409, 1]],
    ["doppeltes Tempo", { playbackRate: 2 }, (n) => n.start(at(10)), [11, 300, 509, 510], [0.003000000026077032, 0.7326732873916626, 0.5809999704360962, 0.4752475321292877, 0.9990000128746033, 0.603960394859314, 0, 0], [10, 509, 1]],
    ["drei Halbtöne höher", { playbackRate: 2 ** (3 / 12) }, (n) => n.start(at(50.6), at(20), at(700)), [51, 52, 400, 639], [0.02147568203508854, 0.5009927153587341, 0.022664889693260193, 0.2717529237270355, 0.4365089535713196, 0.5428836941719055, 0.7207294702529907, 0.6632617115974426], [51, 639, 1]],
    ["krummer Ausschnitt, umgestimmt", { playbackRate: 2 ** (3 / 12) }, (n) => n.start(at(50.6), at(20.7), at(700.4)), [51, 52, 400, 639, 640], [0.022175682708621025, 0.5817455053329468, 0.02336489036679268, 0.19307847321033478, 0.43720895051956177, 0.5903666019439697, 0.7214294672012329, 0.4902532398700714, 0, 0], [51, 639, 1]],
    ["fünf Halbtöne tiefer", { detune: -500 }, (n) => n.start(), [1, 700, 1300], [0.0017491535982117057, 0.2744424045085907, 0.5254074931144714, 0.7021905779838562, 0.9748996496200562, 0.7751034498214722], [0, 1334, 1]],
    ["Schleife", { loop: true, loopStart: at(100), loopEnd: at(300) }, (n) => { n.start(); n.stop(at(2000.5)) }, [299, 300, 1999, 2000, 2001], [0.30000001192092896, 0.5346534848213196, 0.10100000351667404, 0.6336633563041687, 0.20000000298023224, 0.9009901285171509, 0.20100000500679016, 0.2673267424106598, 0, 0], [0, 2000, 1]],
    ["krumme Schleife mit Dauer", { loop: true, loopStart: at(100.5), loopEnd: at(300.25), playbackRate: 1.3 }, (n) => n.start(0, at(50), at(2000)), [100, 192, 193, 1000, 1539], [0.1809999942779541, 0.940592348575592, 0.30059999227523804, 0.754452109336853, 0.10214998573064804, 0.054947126656770706, 0.1524999439716339, 0.4999825060367584, 0, 0], [0, 1538, 1]],
    ["44,1 kHz", {}, (n) => n.start(at(20)), [21, 500, 1107, 1108, 1109], [0.0019187501166015863, 0.3365717828273773, 0.44200000166893005, 0.5544554591178894, 0.9996812343597412, 0.8535272479057312, 1.000599980354309, 1.1900990009307861, 0, 0], [20, 1108, 1], 44100],
    ["96 kHz", {}, (n) => n.start(at(20), 0.002), [20, 21, 423, 424], [0.19300000369548798, 0.3366336524486542, 0.19499999284744263, 0.06930693238973618, 0.9990000128746033, 0.603960394859314, 0, 0], [20, 423, 1], 96000],
    ["stop vor dem Ende", {}, (n) => { n.start(); n.stop(at(400)) }, [399, 400], [0.4000000059604645, 0.1683168262243271, 0, 0], [0, 399, 1]],
  ]
  it.each(cases)("%s", async (_, options, go, places, wanted, span, rate) => {
    const [got, marks] = await play(options, go, places, rate)
    same(got, wanted, 2e-6)
    expect(marks).toEqual(span)
  })

  it("Zwischenwerte an der Naht einer Schleife", async () => {
    const loop = async (options: BufferSourceOptions, offset: number, places: number[]) => {
      const ctx = new OfflineAudioContext(1, 4096, RATE), buffer = new AudioBuffer({ length: 1000, sampleRate: RATE })
      for (let i = 0; i < 1000; i++) buffer.getChannelData(0)[i] = ((i * 37) % 101) / 101
      const node = new AudioBufferSourceNode(ctx, { buffer, loop: true, ...options })
      node.start(0, at(offset))
      node.connect(ctx.destination)
      const out = (await ctx.startRendering()).getChannelData(0)
      return places.map((i) => out[i])
    }
    same(await loop({ loopStart: at(100.5), loopEnd: at(300.25), playbackRate: 0.3 }, 299, [2, 3, 4, 5, 6, 670]),
      [0.7544555068016052, 0.8643564581871033, 0.7207920551300049, 0.1584157943725586, 0.018316857516765594, 0.31682661175727844], 2e-5)
    same(await loop({ playbackRate: 0.7 }, 990, [12, 13, 14, 15, 1443]), [0.7504950165748596, 0.8732674717903137, 0.1940595656633377, 0.18316826224327087, 0.03662736341357231], 2e-5)
  })
})
