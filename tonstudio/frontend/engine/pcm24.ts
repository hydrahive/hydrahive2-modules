// Klang → PCM mit 24 Bit, kleinstes Byte zuerst, Kanäle verschachtelt, ohne Kopf. Immer nur ein Stück: Die ganze Datei läge
// sonst ein zweites Mal im Speicher.

/** 2 Kanäle zu 3 Byte */
export const FRAME_BYTES = 6
const FULL = 2 ** 23

/** Samples `first` bis `last` aller Kanäle. Über 0 dB wird abgeschnitten, mehr passt nicht hinein. */
export function interleave24(sides: readonly Float32Array[], first: number, last: number, factor = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array((last - first) * sides.length * 3)
  for (let i = first, at = 0; i < last; i++) {
    for (const side of sides) {
      const v = Math.max(-FULL, Math.min(FULL - 1, Math.round(side[i] * factor * FULL)))
      out[at++] = v
      out[at++] = v >> 8
      out[at++] = v >> 16
    }
  }
  return out
}

/** Bytes `from` bis `to` der fertigen Stereo-Datei. Die Grenzen dürfen mitten in einem Wert liegen. */
export function pcm24(sides: readonly Float32Array[], from: number, to: number, factor = 1): Uint8Array<ArrayBuffer> {
  const first = Math.floor(from / FRAME_BYTES), last = Math.ceil(to / FRAME_BYTES)
  const [left, right = left] = sides
  return interleave24([left, right], first, last, factor).subarray(from - first * FRAME_BYTES, to - first * FRAME_BYTES)
}
