// Klang → PCM mit 24 Bit, kleinstes Byte zuerst, stereo verschachtelt, ohne Kopf. Immer nur ein Stück: Die ganze Datei läge
// sonst ein zweites Mal im Speicher.

/** 2 Kanäle zu 3 Byte */
export const FRAME_BYTES = 6
const FULL = 2 ** 23

/** Bytes `from` bis `to` der fertigen Datei. Die Grenzen dürfen mitten in einem Wert liegen. Über 0 dB wird abgeschnitten, mehr passt nicht hinein. */
export function pcm24(sides: readonly Float32Array[], from: number, to: number, factor = 1): Uint8Array<ArrayBuffer> {
  const first = Math.floor(from / FRAME_BYTES), last = Math.ceil(to / FRAME_BYTES)
  const out = new Uint8Array((last - first) * FRAME_BYTES)
  const [left, right = left] = sides
  for (let i = first, at = 0; i < last; i++) {
    for (const side of [left, right]) {
      const v = Math.max(-FULL, Math.min(FULL - 1, Math.round(side[i] * factor * FULL)))
      out[at++] = v
      out[at++] = v >> 8
      out[at++] = v >> 16
    }
  }
  return out.subarray(from - first * FRAME_BYTES, to - first * FRAME_BYTES)
}
