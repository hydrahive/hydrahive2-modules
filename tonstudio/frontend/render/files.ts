// Lesen und Schreiben über Dateien, die der Aufrufer schon geöffnet hat. Gelesen wird mit fester Stelle: Wo der Aufrufer in der
// Datei gerade steht, ist egal. Geschrieben wird der Reihe nach, das geht auch in eine Pipe.
import { fstatSync, readSync, writeSync } from "node:fs"
import { AudioBuffer } from "./audio/buffer"
import type { SoundFile } from "./job"
import { RenderError, type RenderErrorCode } from "./renderError"

export const MAX_BANK_BYTES = 1024 * 1024 * 1024
/** Werte je Kanal, die auf einmal durch den Speicher gehen */
export const CHUNK_FRAMES = 65536
const BYTES = 4

function fill(fd: number, to: Uint8Array, position: number, code: RenderErrorCode, at: string): void {
  try {
    for (let done = 0; done < to.length;) {
      const count = readSync(fd, to, done, to.length - done, position + done)
      if (count === 0) throw new Error("Die Datei endet zu früh")
      done += count
    }
  } catch (e) {
    throw new RenderError(code, at, e)
  }
}

function sizeOf(fd: number, code: RenderErrorCode, at: string): number {
  try {
    const stat = fstatSync(fd)
    if (stat.isFile()) return stat.size
  } catch (e) {
    throw new RenderError(code, at, e)
  }
  throw new RenderError(code, at)
}

export function readBank(fd: number, at: string): ArrayBuffer {
  const size = sizeOf(fd, "bank_unreadable", at)
  if (size === 0 || size > MAX_BANK_BYTES) throw new RenderError("bank_unreadable", at)
  const out = new Uint8Array(size)
  fill(fd, out, 0, "bank_unreadable", at)
  return out.buffer
}

/** Die Länge muss genau stimmen: Sonst passen Rate oder Kanäle nicht zu dem, was im Auftrag steht. */
export function readSound({ fd, frames, channels }: SoundFile, sampleRate: number, at: string): AudioBuffer {
  if (sizeOf(fd, "sound_unreadable", at) !== frames * channels * BYTES) throw new RenderError("sound_unreadable", at)
  const sound = new AudioBuffer({ length: frames, numberOfChannels: channels, sampleRate })
  const sides = Array.from({ length: channels }, (_, c) => sound.getChannelData(c)), part = new Float32Array(Math.min(frames, CHUNK_FRAMES) * channels)
  for (let start = 0; start < frames; start += CHUNK_FRAMES) {
    const count = Math.min(CHUNK_FRAMES, frames - start), values = part.subarray(0, count * channels)
    fill(fd, new Uint8Array(part.buffer, 0, values.length * BYTES), start * channels * BYTES, "sound_unreadable", at)
    // Ein einziger ungültiger Wert machte über Filter und Hall den Rest des Songs stumm.
    if (!values.every(Number.isFinite)) throw new RenderError("sound_unreadable", at)
    for (let c = 0; c < channels; c++) for (let i = 0; i < count; i++) sides[c][start + i] = values[i * channels + c]
  }
  return sound
}

/** Schreibt stereo verschränkt als f32le, ergibt den Spitzenpegel (1 ist Vollaussteuerung). */
export function writeSound(fd: number, sound: Pick<AudioBuffer, "length" | "getChannelData">): number {
  const left = sound.getChannelData(0), right = sound.getChannelData(1), part = new Float32Array(2 * CHUNK_FRAMES)
  let peak = 0
  for (let start = 0; start < sound.length; start += CHUNK_FRAMES) {
    const count = Math.min(CHUNK_FRAMES, sound.length - start)
    for (let i = 0; i < count; i++) {
      const l = left[start + i], r = right[start + i]
      if (!Number.isFinite(l) || !Number.isFinite(r)) throw new RenderError("render_failed", "output")
      peak = Math.max(peak, Math.abs(l), Math.abs(r))
      part[2 * i] = l
      part[2 * i + 1] = r
    }
    write(fd, new Uint8Array(part.buffer, 0, 2 * count * BYTES))
  }
  return peak
}

function write(fd: number, bytes: Uint8Array): void {
  try {
    for (let done = 0; done < bytes.length;) done += writeSync(fd, bytes, done, bytes.length - done)
  } catch (e) {
    throw new RenderError("output_failed", "output", e)
  }
}
