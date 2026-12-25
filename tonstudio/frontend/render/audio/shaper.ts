// Verzerrer: Jeder Wert wandert durch eine Kurve. Übertragen aus Chromium (modules/webaudio/wave_shaper_handler.cc), gerundet wird
// dort wie hier nach jedem Schritt auf 32 Bit.
// Copyright 2022 The Chromium Authors
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
//    * Redistributions of source code must retain the above copyright
// notice, this list of conditions and the following disclaimer.
//    * Redistributions in binary form must reproduce the above
// copyright notice, this list of conditions and the following disclaimer
// in the documentation and/or other materials provided with the
// distribution.
//    * Neither the name of Google LLC nor the names of its
// contributors may be used to endorse or promote products derived from
// this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
import { AudioNode, type NodeOptions } from "./node"
import type { RenderClock } from "./ports"
import { Doubler } from "./resample"
import { BLOCK } from "./timeline"

export type Oversample = "none" | "2x" | "4x"
export interface ShaperOptions extends NodeOptions {
  curve?: ArrayLike<number> | null
  oversample?: Oversample
}
const f = Math.fround
/** So viele Blöcke nach dem letzten Wert ist auch bei vierfacher Rate alles heraus. */
const TAIL = 5
/** Stufen der Verdopplung für einen Kanal */
const stages = (from?: Doubler[]) => [new Doubler(BLOCK, from?.[0]), new Doubler(2 * BLOCK, from?.[1])]

export class WaveShaperNode extends AudioNode {
  private shape: Float32Array<ArrayBuffer> | null = null
  private rate: Oversample
  private sides: Doubler[][] = []
  /** Blöcke seit dem letzten Klang und seit alle Kanäle gebraucht wurden */
  private quietFor = TAIL
  private narrowFor = 0

  constructor(context: RenderClock, { curve = null, oversample = "none", ...own }: ShaperOptions = {}) {
    super(context, {}, own)
    this.rate = oversample
    this.curve = curve
  }

  get curve(): Float32Array<ArrayBuffer> | null {
    return this.shape
  }

  /** Ohne Kurve geht der Klang unverändert und ohne Verzögerung hindurch. */
  set curve(curve: ArrayLike<number> | null) {
    if (curve && curve.length < 2) throw new DOMException("Die Kurve braucht mindestens zwei Werte", "InvalidStateError")
    this.shape = curve && Float32Array.from(curve)
  }

  get oversample(): Oversample {
    return this.rate
  }

  set oversample(rate: Oversample) {
    if (rate !== this.rate) this.sides = []
    this.rate = rate
  }

  protected process(): void {
    const input = this.inputs[0].pull(), { bus } = this.outputs[0], { shape, sides, rate } = this
    const width = input.data.length, tail = shape && rate !== "none" ? TAIL : 0
    this.quietFor = input.silent ? this.quietFor + 1 : 0
    this.narrowFor = width < sides.length ? this.narrowFor + 1 : 0
    // Wird der Eingang mono, klingt die zweite Seite noch aus.
    if (this.narrowFor > tail || tail === 0) sides.length = Math.min(sides.length, width)
    while (sides.length < width) sides.push(stages(sides[0]))
    // Eine Kurve, die aus Stille einen Wert macht, klingt immer.
    if (this.quietFor > tail && (!shape || valueAt(shape, 0) === 0)) return bus.quiet(sides.length)
    const from = sides.map((_, c) => input.data[Math.min(c, width - 1)]), out = bus.open(sides.length)
    sides.forEach(([one, two], c) => {
      if (!shape) out[c].set(from[c])
      else if (rate === "none") bend(shape, from[c], out[c])
      else {
        one.up(from[c])
        if (rate === "4x") {
          two.up(one.double)
          bend(shape, two.double, two.double)
          two.down(one.double)
        } else bend(shape, one.double, one.double)
        one.down(out[c])
      }
    })
  }
}

function bend(shape: Float32Array, from: Float32Array, to: Float32Array): void {
  for (let i = 0; i < from.length; i++) to[i] = valueAt(shape, from[i])
}

/** −1 ist der erste Wert der Kurve, 1 der letzte. Dazwischen gerade Linien. */
function valueAt(shape: Float32Array, x: number): number {
  const last = shape.length - 1, place = Math.min(last, Math.max(0, f(f(x + 1) * f(0.5 * last))))
  const i = Math.floor(place), a = shape[i], b = shape[Math.min(last, i + 1)]
  return f(a + f(f(place - i) * f(b - a)))
}
