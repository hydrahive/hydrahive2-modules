// Filter gegen Werte, die Chromium 145 für dieselben Aufbauten gerechnet hat
import { describe, it } from "vitest"
import { BiquadFilterNode, type FilterType } from "./biquad"
import { heard, RATE, same } from "./testSound"

describe("Filter", () => {
  const TYPES: FilterType[] = ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"]

  it("alle acht Arten, stereo, mit Ausklang nach dem Ende", async () => {
    const wanted = [
      [-0.9619147181510925, -0.4059374928474426, 0.8155803084373474, 0.39178788661956787, -0.2818169593811035, -0.15709775686264038],
      [0.4470187723636627, 0.2552163004875183, -0.018888486549258232, -0.12776194512844086, 0.25424766540527344, 0.14806947112083435],
      [-0.11204405128955841, -0.024383287876844406, -0.00039195994031615555, 0.022625857964158058, 0.08924122899770737, 0.0874524638056755],
      [-1.4316245317459106, -0.47288697957992554, 1.6529961824417114, 0.6322482228279114, -0.03077961876988411, -0.004609846975654364],
      [-0.5192924737930298, -0.05253814160823822, 0.9676188826560974, 0.46381911635398865, 0.04430682957172394, 0.020662017166614532],
      [-0.7717883586883545, -0.20040521025657654, 0.8552232980728149, 0.37614741921424866, 0.10073214024305344, 0.10745061188936234],
      [-0.571750283241272, -0.1556166410446167, 0.8984310030937195, 0.3750119209289551, -0.08924125880002975, -0.0874524787068367],
      [-0.45970618724823, -0.13123339414596558, 0.8988229632377625, 0.35238608717918396, -0.17848211526870728, -0.17490501701831818],
    ]
    for (const [n, type] of TYPES.entries()) {
      same(await heard(1536, (ctx) => new BiquadFilterNode(ctx, { type, frequency: 1500, Q: 3, gain: 6, detune: 200 }), [10, 700, 1040], { two: true }), wanted[n])
    }
  })

  it("an den Rändern der Frequenz und ohne Güte", async () => {
    const at63 = async (options: object) => (await heard(128, (ctx) => new BiquadFilterNode(ctx, { gain: 6, ...options }), [63]))[0]
    const edge: number[] = [], plain = 0.9920951128005981, loud = 1.979490041732788
    for (const type of TYPES) for (const frequency of [0, 24000]) edge.push(await at63({ type, frequency }))
    same(edge, [0, plain, plain, 0, 0, 0, plain, loud, loud, ...new Array<number>(7).fill(plain)])
    same(await Promise.all((["bandpass", "peaking", "notch", "allpass"] as const).map((type) => at63({ type, frequency: 1000, Q: 0 }))), [plain, loud, 0, -plain])
  })

  it("bewegte Frequenz gilt je Abtastwert", async () => {
    same(await heard(1536, (ctx) => {
      const node = new BiquadFilterNode(ctx, { frequency: 200, Q: 6 })
      node.frequency.setValueAtTime(200, 0).exponentialRampToValueAtTime(8000, 1000 / RATE)
      return node
    }, [100, 500, 900, 1030]), [-0.07280245423316956, 0.6436259746551514, -1.7665199041366577, 0.2153630405664444])
  })
})
