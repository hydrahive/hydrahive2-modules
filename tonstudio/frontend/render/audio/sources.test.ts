// Quellen gegen Werte, die Chromium 145 für dieselben Aufbauten gerechnet hat
import { describe, expect, it } from "vitest"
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
