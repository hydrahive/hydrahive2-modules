// Kompressor, übertragen aus Chromium (platform/audio/dynamics_compressor.cc): Die Norm legt seinen Klang nicht genau fest.
// Gerundet wird überall dort auf 32 Bit, wo dort `float` steht. Anders als dort hält er bei langer Stille seinen Zustand nicht an.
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
import { AudioNode, type NodeOptions } from "./node"
import { attackRate, Curve, releaseRate, toDb, toLinear } from "./compressorCurve"
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"

export interface CompressorOptions extends NodeOptions {
  threshold?: number
  knee?: number
  ratio?: number
  attack?: number
  release?: number
}

const f = Math.fround
/** So oft wird das Ziel der Absenkung neu bestimmt */
const STEP = 32
const RING = 1024
const HALF_PI = f(Math.PI / 2)
export class DynamicsCompressorNode extends AudioNode {
  readonly threshold: AudioParam
  readonly knee: AudioParam
  readonly ratio: AudioParam
  readonly attack: AudioParam
  readonly release: AudioParam
  private readonly curve = new Curve()
  /** Vorlauf: Der Klang kommt so viel später, die Absenkung ist dann schon da. */
  private readonly ahead: number
  private readonly rings = [new Float32Array(RING), new Float32Array(RING)]
  private at = 0
  /** Blöcke, die der Vorlauf noch klingt */
  private left = 0
  /** Geglättete Dämpfung, auf die der Regler zugeht, und der Regler selbst */
  private wanted = 0
  private now = 1
  /** Größter Abstand seit Beginn der Absenkung, −1: Er lässt gerade los. */
  private widest = -1

  constructor(context: RenderClock, { threshold = -24, knee = 30, ratio = 12, attack = 0.003, release = 0.25, ...own }: CompressorOptions = {}) {
    super(context, { channelCountMode: "clamped-max" }, own)
    const param = (start: number, value: number, min: number, max: number) => new AudioParam(context, start, value, { min, max, perBlock: true })
    this.threshold = param(-24, threshold, -100, 0)
    this.knee = param(30, knee, 0, 40)
    this.ratio = param(12, ratio, 1, 20)
    this.attack = param(0.003, attack, 0, 1)
    this.release = param(0.25, release, 0, 1)
    this.ahead = Math.min(RING - 1, Math.floor(f(f(0.006) * context.sampleRate)))
  }

  /** Jetzige Absenkung in dB, ohne die Trägheit der Anzeige im Browser */
  get reduction(): number {
    return toDb(f(Math.sin(f(HALF_PI * this.now))))
  }

  protected process(): void {
    const input = this.inputs[0].pull(), { bus } = this.outputs[0], { curve, rings, ahead } = this, { sampleRate } = this.context
    for (const p of [this.threshold, this.knee, this.ratio, this.attack, this.release]) p.read()
    curve.set(this.threshold.level, this.knee.level, this.ratio.level)
    this.left = input.silent ? this.left - 1 : Math.ceil(ahead / BLOCK) + 1
    const makeup = f(f(1 / curve.at(1)) ** f(0.6)), slow = f(f(0.0025) * sampleRate), calm = f(toLinear(f(2 / slow)) - 1)
    const a = input.data[0], b = input.data[1] ?? a, out = this.left > 0 ? bus.open(2) : null
    for (let i = 0; i < BLOCK;) {
      const goal = f(f(Math.asin(this.wanted)) / HALF_PI), rate = this.rate(goal)
      for (const end = i + STEP; i < end; i++, this.at = (this.at + 1) % RING) {
        const l = a[i], r = b[i], peak = Math.max(Math.abs(l), Math.abs(r)), to = (this.at + ahead) % RING
        rings[0][to] = l
        rings[1][to] = r
        const part = peak <= 1e-4 ? 1 : f(curve.at(peak) / peak)
        // Bis 2 dB Dämpfung ist das Tempo immer dasselbe.
        const back = part > this.wanted ? (part > 0.8 ? calm : f(toLinear(f(Math.max(2, -toDb(part)) / slow)) - 1)) : 1
        this.wanted = Math.min(1, f(this.wanted + f(f(part - this.wanted) * back)))
        const next = rate < 1 ? f(this.now + f(f(goal - this.now) * rate)) : f(this.now * rate)
        this.now = rate < 1 || next < 1 ? next : 1
        if (!out) continue
        const gain = f(makeup * f(Math.sin(f(HALF_PI * this.now))))
        out[0][i] = rings[0][this.at] * gain
        out[1][i] = rings[1][this.at] * gain
      }
    }
    if (!out) bus.quiet(2)
  }

  /** Tempo je Wert: unter 1 der Anteil, um den er sich dem Ziel nähert, sonst der Faktor, um den er loslässt. */
  private rate(goal: number): number {
    const apart = goal === 0 ? 1 : toDb(f(this.now / goal)), { sampleRate } = this.context
    if (goal > this.now) {
      this.widest = -1
      return releaseRate(Number.isFinite(apart) ? apart : -1, f(sampleRate * this.release.level))
    }
    if (this.widest === -1 || this.widest < apart) this.widest = apart
    return attackRate(this.widest, f(Math.max(f(0.001), this.attack.level) * sampleRate))
  }
}
