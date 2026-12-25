// Doppelte Abtastrate und zurück, übertragen aus Chromium (platform/audio/up_sampler.cc und down_sampler.cc). Hin und zurück
// verzögert den Klang um 128 Werte. Gefaltet wird mit 64 Bit, Chromium rechnet die Summen mit 32.
/*
 * Copyright (C) 2013 Google Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are
 * met:
 *
 *     * Redistributions of source code must retain the above copyright
 * notice, this list of conditions and the following disclaimer.
 *     * Redistributions in binary form must reproduce the above
 * copyright notice, this list of conditions and the following disclaimer
 * in the documentation and/or other materials provided with the
 * distribution.
 *     * Neither the name of Google Inc. nor the names of its
 * contributors may be used to endorse or promote products derived from
 * this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
 * A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
 * OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
 * SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
 * LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
 * THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

/** Länge der Filterkerne */
const TAPS = 128
const HALF = TAPS / 2

const sinc = (x: number): number => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x))
/** Blackman-Fenster, `x` von 0 bis 1 */
const fade = (x: number): number => 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x)
/** Werte genau zwischen zwei Abtastwerten */
const BETWEEN = Float32Array.from({ length: TAPS }, (_, i) => sinc(i - HALF + 0.5) * fade((i + 0.5) / TAPS))
/** Halbbandfilter, nur jeder zweite Wert: Die übrigen sind 0, bis auf 0,5 in der Mitte. */
const HALFBAND = Float32Array.from({ length: TAPS }, (_, i) => 0.5 * sinc((2 * i + 1 - TAPS) / 2) * fade((2 * i + 1) / (2 * TAPS)))

/** Die letzten Werte vor dem Block und der Block selbst */
class Memory {
  readonly all: Float32Array
  private readonly size: number

  constructor(size: number, from?: Memory) {
    this.size = size
    this.all = from ? from.all.slice() : new Float32Array(TAPS + size)
  }

  /** Platz für den neuen Block, der alte rückt nach vorn. */
  next(): Float32Array {
    this.all.copyWithin(0, this.size)
    return this.all.subarray(TAPS)
  }

  /** Wert des Filters an dieser Stelle des Blocks. Beide Kerne sind symmetrisch, das spart die Hälfte der Multiplikationen. */
  filtered(kernel: Float32Array, i: number): number {
    const { all } = this
    let sum = 0
    for (let k = 0, late = TAPS + i, early = i + 1; k < HALF; k += 4, late -= 4, early += 4) {
      sum += kernel[k] * (all[late] + all[early]) + kernel[k + 1] * (all[late - 1] + all[early + 1])
        + kernel[k + 2] * (all[late - 2] + all[early + 2]) + kernel[k + 3] * (all[late - 3] + all[early + 3])
    }
    return sum
  }
}

/** Ein Kanal auf dem Weg zur doppelten Rate und zurück. `size`: Werte je Block bei einfacher Rate */
export class Doubler {
  readonly double: Float32Array
  private readonly size: number
  private readonly before: Memory
  /** Bei doppelter Rate: Werte an ungeraden und an geraden Stellen */
  private readonly odd: Memory
  private readonly even: Memory
  /** Letzter Wert des vorigen Blocks bei doppelter Rate */
  private last = 0

  constructor(size: number, from?: Doubler) {
    this.size = size
    this.double = new Float32Array(2 * size)
    this.before = new Memory(size, from?.before)
    this.odd = new Memory(size, from?.odd)
    this.even = new Memory(size, from?.even)
    this.last = from?.last ?? 0
  }

  /** Ergebnis steht in `double`. */
  up(input: Float32Array): void {
    const { before, double, size } = this
    before.next().set(input)
    for (let i = 0; i < size; i++) {
      double[2 * i] = before.all[TAPS + i - HALF]
      double[2 * i + 1] = before.filtered(BETWEEN, i)
    }
  }

  /** Rechnet `double` zurück nach `out`. */
  down(out: Float32Array): void {
    const { odd, even, double, size } = this, o = odd.next(), e = even.next()
    for (let i = 0; i < size; i++) {
      o[i] = i === 0 ? this.last : double[2 * i - 1]
      e[i] = double[2 * i]
    }
    this.last = double[2 * size - 1]
    for (let i = 0; i < size; i++) out[i] = Math.fround(odd.filtered(HALFBAND, i)) + 0.5 * even.all[TAPS + i - HALF]
  }
}
