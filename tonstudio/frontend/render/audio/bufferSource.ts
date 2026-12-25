// Spielt einen Puffer ab. Übertragen aus Chromium (modules/webaudio/audio_buffer_source_handler.cc), wo sich Version 145 anders
// verhält als der heutige Quelltext, gilt das Gemessene: Der Einstieg rundet auf ganze Werte, die Dauer einer Schleife ist Hörzeit.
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
import type { AudioBuffer } from "./buffer"
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { checked, framesAt, ScheduledSourceNode } from "./scheduled"

export interface BufferSourceOptions {
  buffer?: AudioBuffer | null
  playbackRate?: number
  detune?: number
  loop?: boolean
  loopStart?: number
  loopEnd?: number
}
const MAX_RATE = 1024

export class AudioBufferSourceNode extends ScheduledSourceNode {
  readonly playbackRate: AudioParam
  readonly detune: AudioParam
  loop: boolean
  loopStart: number
  loopEnd: number
  private sound: AudioBuffer | null = null
  /** Ausschnitt in Sekunden. Er steht erst fest, wenn auch der Puffer da ist. */
  private offset = 0
  private duration = Infinity
  /** Lesestelle im Puffer, `null`: noch nichts gelesen */
  private place: number | null = null

  constructor(context: RenderClock, { buffer = null, playbackRate = 1, detune = 0, loop = false, loopStart = 0, loopEnd = 0 }: BufferSourceOptions = {}) {
    super(context)
    this.playbackRate = new AudioParam(context, 1, playbackRate, { perBlock: true })
    this.detune = new AudioParam(context, 0, detune, { perBlock: true })
    this.loop = loop
    this.loopStart = loopStart
    this.loopEnd = loopEnd
    this.buffer = buffer
  }

  get buffer(): AudioBuffer | null {
    return this.sound
  }

  set buffer(buffer: AudioBuffer | null) {
    if (buffer && this.sound) throw new DOMException("Die Quelle hat schon einen Puffer", "InvalidStateError")
    this.sound = buffer
  }

  /** `offset` und `duration` zählen im Puffer, bei einer Schleife zählt `duration` in Hörzeit. */
  override start(when = 0, offset = 0, duration = Infinity): void {
    checked(offset)
    checked(duration)
    super.start(when)
    this.offset = offset
    this.duration = duration
    if (this.loop && duration < Infinity) this.stop(Math.max(when, this.context.currentTime) + duration)
  }

  protected process(): void {
    this.playbackRate.read()
    this.detune.read()
    const span = this.span(), { bus } = this.outputs[0], { sound } = this
    if (!sound) {
      if (span) this.finish()
      return bus.quiet(1)
    }
    const channels = sound.numberOfChannels
    if (!span) return bus.quiet(channels)
    const { length, sampleRate, duration } = sound, begin = Math.min(this.offset, duration)
    const pitch = 2 ** Math.fround(this.detune.level / 1200)
    const rate = Math.min(MAX_RATE, Math.max(0, (sampleRate / this.context.sampleRate) * this.playbackRate.level * pitch))
    let end = this.loop ? length : Math.min(length, Math.round(framesAt(begin + this.duration, sampleRate))), round = end
    if (this.loop && this.loopStart >= 0 && this.loopEnd > this.loopStart) {
      end = Math.min(this.loopEnd * sampleRate, end)
      round = end - this.loopStart * sampleRate
    }
    let place = this.place ?? Math.round(framesAt(begin, sampleRate))
    if (this.loop && place >= end) place = Math.min(length - 1, Math.max(0, this.loopStart * sampleRate))
    place += span.late * rate
    if (rate > round) return bus.quiet(channels)

    const out = bus.open(channels), sides = out.map((_, c) => sound.getChannelData(c))
    for (const side of out) side.fill(0)
    for (let i = span.first; i < span.end; i++) {
      if (place >= end) {
        if (!this.loop) {
          this.finish()
          break
        }
        place = end - round + ((place - end) % round)
      }
      const at = Math.floor(place), share = place - at
      const next = at + 1 < length ? at + 1 : this.loop ? Math.max(0, Math.floor(place + 1 - round)) : at
      for (let c = 0; c < channels; c++) {
        const side = sides[c]
        // Hinter dem letzten Wert geht es in derselben Richtung weiter.
        out[c][i] = share === 0 ? side[at] : next === at && at > 0 ? side[at] + (side[at] - side[at - 1]) * share : (1 - share) * side[at] + share * side[next]
      }
      place += rate
    }
    if (!this.loop && place >= end) this.finish()
    this.place = place
  }
}
