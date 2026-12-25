// Prüfklang für die Tests der Bausteine
import { expect } from "vitest"
import { OfflineAudioContext } from "./context"
import type { AudioNode } from "./node"
import { ChannelMergerNode, ConstantSourceNode } from "./nodes"

export const RATE = 48000
export interface Sound { two?: boolean; level?: number; end?: number }

/** Sägezahn aus Rampen bis `end`, danach Stille. Rechts doppelt so schnell und halb so laut. */
function saw(ctx: OfflineAudioContext, { two = false, level = 1, end = 1024 }: Sound): AudioNode {
  const side = (n: number, top: number) => {
    const node = new ConstantSourceNode(ctx, { offset: 0 })
    // Sprünge liegen zwischen zwei Abtastwerten: Genau darauf rundet Chromium manche Zeiten einen Wert später.
    node.offset.setValueAtTime(-top, 0)
    for (let k = 1; k <= end / n; k++) node.offset.linearRampToValueAtTime(top, (k * n - 0.75) / RATE).setValueAtTime(-top, (k * n - 0.5) / RATE)
    node.start()
    node.stop(end / RATE)
    return node
  }
  if (!two) return side(64, level)
  const both = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
  side(64, level).connect(both, 0, 0)
  side(32, level / 2).connect(both, 0, 1)
  return both
}
/** Werte an diesen Stellen, bei stereo je links und rechts */
export async function heard(length: number, make: (ctx: OfflineAudioContext) => AudioNode, places: number[], sound: Sound = {}): Promise<number[]> {
  const ctx = new OfflineAudioContext(2, length, RATE)
  saw(ctx, sound).connect(make(ctx)).connect(ctx.destination)
  const out = await ctx.startRendering()
  return places.flatMap((i) => (sound.two ? [0, 1] : [0]).map((c) => out.getChannelData(c)[i]))
}
export function same(got: number[], wanted: number[], within = 1e-6): void {
  expect(got.length).toBe(wanted.length)
  got.forEach((v, i) => expect(Math.abs(v - wanted[i]), `Wert ${i}: ${v} statt ${wanted[i]}`).toBeLessThan(within))
}
