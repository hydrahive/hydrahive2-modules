// Spielt einen Puffer ab. Übertragen aus Chromium (modules/webaudio/audio_buffer_source_handler.cc), verglichen mit Version 156.
// Ältere Versionen runden den Einstieg immer auf ganze Werte und zählen die Dauer einer Schleife anders.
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

export class AudioBufferSourceNode extends ScheduledSourceNode {
  readonly playbackRate: AudioParam
  readonly detune: AudioParam
  loop: boolean
  loopStart: number
  loopEnd: number
  private sound: AudioBuffer | null
  /** Ausschnitt in Sekunden des Puffers */
  private offset = 0
  private duration = Infinity
  /** Lesestelle im Puffer, `null`: noch nichts gelesen */
  private place: number | null = null
  /** So viele Werte des Puffers sind schon gespielt, in einer Schleife alle Durchläufe zusammen */
  private played = 0

  constructor(context: RenderClock, { buffer = null, playbackRate = 1, detune = 0, loop = false, loopStart = 0, loopEnd = 0 }: BufferSourceOptions = {}) {
    super(context)
    this.playbackRate = new AudioParam(context, 1, playbackRate, { perBlock: true })
    this.detune = new AudioParam(context, 0, detune, { perBlock: true })
    this.loop = loop
    this.loopStart = loopStart
    this.loopEnd = loopEnd
    this.sound = buffer
  }

  get buffer(): AudioBuffer | null {
    return this.sound
  }

  set buffer(buffer: AudioBuffer | null) {
    if (buffer && this.sound) throw new DOMException("Die Quelle hat schon einen Puffer", "InvalidStateError")
    this.sound = buffer
  }

  override start(when = 0, offset = 0, duration = Infinity): void {
    checked(offset)
    checked(duration)
    super.start(when)
    this.offset = offset
    this.duration = duration
  }

  protected process(): void {
    this.playbackRate.read()
    this.detune.read()
    const span = this.span(), { bus } = this.outputs[0], { sound } = this
    if (!span || !sound) {
      if (span) this.finish()
      return bus.quiet(sound?.numberOfChannels ?? 1)
    }
    const { length, sampleRate, numberOfChannels } = sound, speed = this.playbackRate.level, cents = this.detune.level
    const rate = Math.min(1024, (sampleRate / this.context.sampleRate) * speed * 2 ** Math.fround(cents / 1200))
    if (rate < 0) throw new DOMException("Rückwärts spielt der Render ohne Browser keinen Puffer", "NotSupportedError")
    const [from, end] = this.bounds(sound), round = end - from
    if (rate > round) return bus.quiet(numberOfChannels)

    const begin = Math.min(this.offset, sound.duration)
    // In Grundstellung auf ganze Werte: Dann kommt der Puffer unverändert heraus.
    let place = this.place ?? (speed === 1 && cents === 0 ? Math.round(framesAt(begin, sampleRate)) : begin * sampleRate)
    if (this.loop && place >= end) place = Math.min(from, length - 1)
    place += span.late * rate
    this.played += span.late * rate
    const rest = Math.max(0, this.duration * sampleRate - this.played), wanted = span.end - span.first
    const count = rest === 0 ? 0 : rate === 0 ? wanted : Math.min(wanted, Math.ceil(rest / rate))
    const out = bus.open(numberOfChannels), sides = out.map((_, c) => sound.getChannelData(c))
    for (const side of out) side.fill(0)
    for (let i = span.first; i < span.first + count && place < end; i++) {
      const at = Math.floor(place), share = place - at
      const next = this.loop && at + 1 >= end ? Math.max(0, Math.floor(round >= 1 ? place + 1 - round : from)) : Math.min(at + 1, length - 1)
      for (let c = 0; c < numberOfChannels; c++) {
        const side = sides[c]
        // Hinter dem letzten Wert geht es in derselben Richtung weiter.
        out[c][i] = next === at && at > 0 ? side[at] + (side[at] - side[at - 1]) * share : (1 - share) * side[at] + share * side[next]
      }
      place += rate
      if (this.loop && place >= end) place = from + ((place - end) % round)
    }
    this.played += count * rate
    this.place = place
    if (count < wanted || place >= end) this.finish()
  }

  /** Anfang und Ende der Schleife, ohne sie der ganze Puffer */
  private bounds({ length, duration, sampleRate }: AudioBuffer): [from: number, end: number] {
    const inside = (time: number) => Math.min(duration, Math.max(0, time))
    const from = inside(this.loopStart), end = this.loopEnd === 0 ? duration : inside(this.loopEnd)
    if (!this.loop || from >= end) return [0, length]
    // Zeiten aus Kommazahlen liegen manchmal einen Hauch neben dem ganzen Wert.
    const exact = (time: number) => (Math.abs(time * sampleRate - Math.round(time * sampleRate)) < 1e-9 * length ? Math.round(time * sampleRate) : time * sampleRate)
    return [exact(from), end < duration ? exact(end) : length]
  }
}
