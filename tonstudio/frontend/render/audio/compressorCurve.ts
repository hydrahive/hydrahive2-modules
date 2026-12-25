// Kennlinie des Kompressors, übertragen aus Chromium (platform/audio/dynamics_compressor.cc). Gerundet wird überall dort auf 32 Bit,
// wo dort `float` steht.
/*
 * Copyright (C) 2011 Google Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Computer, Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

const f = Math.fround
const TWENTIETH = f(0.05)
export const toLinear = (db: number): number => f(10 ** f(TWENTIETH * db))
export const toDb = (level: number): number => f(20 * f(Math.log10(level)))

/** Bis zur Schwelle gerade, dann ein weiches Knie, dahinter das feste Verhältnis */
export class Curve {
  private threshold = NaN
  private knee = NaN
  private ratio = NaN
  /** Schwelle und Ende des Knies als Pegel */
  private start = 0
  private end = 0
  private endDb = 0
  private endLevelDb = 0
  private slope = 1
  /** Krümmung des Knies */
  private k = 1

  set(threshold: number, knee: number, ratio: number): void {
    if (threshold === this.threshold && knee === this.knee && ratio === this.ratio) return
    this.threshold = threshold
    this.knee = knee
    this.ratio = ratio
    this.start = toLinear(threshold)
    this.slope = f(1 / ratio)
    this.endDb = f(threshold + knee)
    this.end = toLinear(this.endDb)
    this.k = this.search()
    this.endLevelDb = toDb(this.bend(this.end, this.k))
  }

  at(level: number): number {
    if (level < this.end) return this.bend(level, this.k)
    return toLinear(f(this.endLevelDb + f(this.slope * f(toDb(level) - this.endDb))))
  }

  private bend(x: number, k: number): number {
    if (x < this.start) return x
    return f(this.start + f(f(1 - f(Math.exp(f(-k * f(x - this.start))))) / k))
  }

  /** Sucht die Krümmung, mit der das Knie am Ende so steil ist wie das feste Verhältnis. */
  private search(): number {
    const x = this.end, x2 = f(x * 1.001), across = f(toDb(x2) - toDb(x))
    let low = f(0.1), high = 10000, k = 5
    for (let i = 0; i < 15; i++) {
      const steep = x < this.start ? 1 : f(f(toDb(this.bend(x2, k)) - toDb(this.bend(x, k))) / across)
      if (steep < this.slope) high = k
      else low = k
      k = f(Math.sqrt(f(low * high)))
    }
    return k
  }
}

/** Loslassen: Kurve vierten Grades durch vier Stufen. Je mehr abgesenkt ist, desto schneller. */
const ZONES = [0.09, 0.16, 0.42, 0.98].map(f)
const RELEASE = [
  [0.9999999999999998, 1.8432219684323923e-16, -1.9373394351676423e-16, 8.824516011816245e-18],
  [-1.5788320352845888, 2.3305837032074286, -0.9141194204840429, 0.1623677525612032],
  [0.5334142869106424, -1.272736789213631, 0.9258856042207512, -0.18656310191776226],
  [0.08783463138207234, -0.1694162967925622, 0.08588057951595272, -0.00429891410546283],
  [-0.042416883008123074, 0.1115693827987602, -0.09764676325265872, 0.028494263462021576],
].map((row) => row.reduce((sum, v, i) => f(sum + f(f(v) * ZONES[i])), 0))

/** Faktor je Wert beim Loslassen. `apart`: Abstand zum Ziel in dB, negativ; `frames`: eingestellte Zeit in Werten */
export function releaseRate(apart: number, frames: number): number {
  const x = f(0.25 * f(Math.min(0, Math.max(-12, apart)) + 12)), x2 = f(x * x)
  const [c0, c1, c2, c3, c4] = RELEASE.map((v) => f(frames * v))
  return toLinear(f(5 / f(f(f(f(c0 + f(c1 * x)) + f(c2 * x2)) + f(c3 * f(x2 * x))) + f(c4 * f(x2 * x2)))))
}

/** Anteil, um den er sich je Wert dem Ziel nähert. `apart`: größter Abstand in dB */
export const attackRate = (apart: number, frames: number): number => f(1 - f(f(0.25 / Math.max(0.5, apart)) ** f(1 / frames)))
