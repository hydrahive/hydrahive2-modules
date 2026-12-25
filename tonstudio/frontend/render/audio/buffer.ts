// Fertiger Klang im Speicher
export interface BufferOptions {
  length: number
  sampleRate: number
  numberOfChannels?: number
}

export class AudioBuffer {
  readonly length: number
  readonly sampleRate: number
  readonly numberOfChannels: number
  private readonly sides: readonly Float32Array<ArrayBuffer>[]

  constructor({ length, sampleRate, numberOfChannels = 1 }: BufferOptions) {
    if (!(length >= 1 && numberOfChannels >= 1 && sampleRate > 0)) throw new DOMException("Ein Puffer braucht mindestens einen Wert, einen Kanal und eine Abtastrate", "NotSupportedError")
    this.length = Math.floor(length)
    this.sampleRate = sampleRate
    this.numberOfChannels = Math.floor(numberOfChannels)
    this.sides = Array.from({ length: this.numberOfChannels }, () => new Float32Array(this.length))
  }

  get duration(): number {
    return this.length / this.sampleRate
  }

  /** Die Werte selbst, keine Kopie */
  getChannelData(channel: number): Float32Array<ArrayBuffer> {
    const side = this.sides[channel] as Float32Array<ArrayBuffer> | undefined
    if (!side) throw new DOMException(`Diesen Kanal gibt es nicht: ${channel}`, "IndexSizeError")
    return side
  }

  /** Was nicht hineinpasst, fällt weg. */
  copyToChannel(source: Float32Array, channel: number, start = 0): void {
    const side = this.getChannelData(channel)
    if (start < side.length) side.set(source.subarray(0, side.length - start), start)
  }

  copyFromChannel(target: Float32Array, channel: number, start = 0): void {
    target.set(this.getChannelData(channel).subarray(start, start + target.length))
  }
}
