// Faltung gegen die direkt gerechnete Summe und gegen Werte aus Chromium 145
import { describe, expect, it } from "vitest"
import { AudioBuffer } from "./buffer"
import { OfflineAudioContext } from "./context"
import { ConvolverNode } from "./convolver"
import { ConstantSourceNode, StereoPannerNode } from "./nodes"
import { OscillatorNode } from "./oscillator"
import { RATE, same } from "./testSound"

/** Abklingender Raum aus einer einfachen Formel, beide Seiten verschieden */
function room(numberOfChannels: number, length: number): AudioBuffer {
  const buffer = new AudioBuffer({ numberOfChannels, length, sampleRate: RATE })
  for (let c = 0; c < numberOfChannels; c++) {
    const side = buffer.getChannelData(c)
    for (let i = 0; i < length; i++) side[i] = (((i * (c ? 7919 : 104729)) % 2003) / 1001.5 - 1) * Math.exp((-3 * i) / length) * 0.1
  }
  return buffer
}

/** Sinus bis `end` durch den Raum, ergibt beide Seiten. `pan`: der Eingang ist stereo */
async function hall(buffer: AudioBuffer, { pan, disableNormalization = true, end = 2000, length = 24000 }: { pan?: number; disableNormalization?: boolean; end?: number; length?: number } = {}): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext(2, length, RATE), tone = new OscillatorNode(ctx), node = new ConvolverNode(ctx, { buffer, disableNormalization })
  tone.start()
  tone.stop(end / RATE)
  if (pan === undefined) tone.connect(node)
  else tone.connect(new StereoPannerNode(ctx, { pan })).connect(node)
  node.connect(ctx.destination)
  const out = await ctx.startRendering()
  return [out.getChannelData(0), out.getChannelData(1)]
}
const at = (sides: Float32Array[]) => [1, 500, 1999, 3000, 9000, 14000].flatMap((i) => sides.map((side) => side[i]))

describe("Hall", () => {
  it("wie Chromium: mono und stereo am Eingang und im Raum", async () => {
    same(at(await hall(room(2, 12000))), [
      -0.005756400991231203, -0.005756400991231203, 0.1349395215511322, -0.11731760203838348, -0.21207201480865479, 0.21522480249404907,
      -0.32542920112609863, -0.16947099566459656, -0.09353728592395782, 0.051349714398384094, 0, 0,
    ])
    same(at(await hall(room(2, 12000), { pan: 0.5 })), [
      -0.0022028794046491385, -0.005318221170455217, 0.05163908004760742, -0.108387291431427, -0.08115643262863159, 0.19884184002876282,
      -0.12453639507293701, -0.15657079219818115, -0.035795144736766815, 0.04744097590446472, 0, 0,
    ])
    const mono = at(await hall(room(1, 12000), { pan: 0.5 }))
    same(mono.slice(0, 7), [-0.0022028794046491385, -0.005318221170455217, 0.05163908004760742, 0.12466787546873093, -0.08115643262863159, -0.19592906534671783, -0.12453639507293701])
    // Nach dem Ende des Eingangs verschluckt Chromium hier die rechte Seite. Bei uns klingt sie aus, mit Absicht.
    expect(mono[7] / mono[6]).toBeCloseTo(1 + Math.SQRT2, 4)
  })

  it("wie Chromium: mit angeglichener Lautheit", async () => {
    same(at(await hall(room(2, 12000), { disableNormalization: false })), [
      -0.0002827199059538543, -0.0002827199059538543, 0.006627415306866169, -0.005761933512985706, -0.010415712371468544, 0.010570543818175793,
      -0.015983127057552338, -0.008323398418724537, -0.004593990743160248, 0.002521990332752466, 0, 0,
    ], 1e-7)
  })

  it("ein Impuls ergibt genau den Raum, vom ersten Wert an und bis zum letzten", async () => {
    // Länger als die zwei ersten Sorten Teilstücke zusammen, dazu krumm
    const buffer = room(2, 20001), ctx = new OfflineAudioContext(2, 21000, RATE), click = new ConstantSourceNode(ctx)
    click.start(77 / RATE)
    click.stop(78 / RATE)
    click.connect(new ConvolverNode(ctx, { buffer, disableNormalization: true })).connect(ctx.destination)
    const out = await ctx.startRendering()
    for (const c of [0, 1]) {
      const side = buffer.getChannelData(c), got = out.getChannelData(c)
      let worst = 0
      for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - (side[i - 77] ?? 0)))
      expect(worst).toBeLessThan(1e-8)
    }
  })

  it("ein kurzer Raum stimmt mit der direkt gerechneten Summe überein, danach ist es still", async () => {
    for (const length of [1, 100, 128, 129, 1500]) {
      const buffer = room(2, length), got = await hall(buffer, { end: 700, length: 3000 })
      const tone = Float64Array.from({ length: 700 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / RATE))
      for (const c of [0, 1]) {
        const side = buffer.getChannelData(c)
        for (let i = 0; i < 3000; i += 7) {
          let sum = 0
          for (let k = Math.max(0, i - 699); k <= Math.min(i, length - 1); k++) sum += side[k] * tone[i - k]
          expect(Math.abs(got[c][i] - sum)).toBeLessThan(2e-6)
        }
      }
      expect(got[0].slice(700 + length + 256).every((v) => v === 0)).toBe(true)
    }
  })

  it("lehnt Räume ab, die er nicht rechnen kann, ohne Raum ist er still", async () => {
    const ctx = new OfflineAudioContext(1, 1, RATE)
    expect(() => new ConvolverNode(ctx, { buffer: new AudioBuffer({ length: 1, sampleRate: 44100 }) })).toThrow("Abtastrate")
    expect(() => new ConvolverNode(ctx, { buffer: new AudioBuffer({ length: 1, sampleRate: RATE, numberOfChannels: 4 }) })).toThrow("einem oder zwei Kanälen")
    const tone = new OscillatorNode(ctx)
    tone.start()
    tone.connect(new ConvolverNode(ctx)).connect(ctx.destination)
    expect((await ctx.startRendering()).getChannelData(0)[0]).toBe(0)
  })
})
