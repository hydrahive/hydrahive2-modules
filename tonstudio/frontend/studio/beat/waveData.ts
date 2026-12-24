// Wellenform einer Datei der Bibliothek. Nur zum Ansehen, deshalb grob abgetastet: Das spart Speicher bei langen Dateien.
import { fetchAudio } from "../../api"

const RATE = 8000
/** Längere oder größere Dateien zeigt das Fenster ohne Wellenform. Beim Dekodieren liegen sie ganz im Speicher. */
export const MAX_WAVE_S = 600
const MAX_WAVE_BYTES = 60 * 1024 * 1024
const KEPT = 4

export interface Wave {
  duration: number
  samples: Float32Array
}
const known = new Map<string, Promise<Wave>>()

export function loadWave(projectId: string, rel: string): Promise<Wave> {
  const key = `${projectId}/${rel}`
  let wave = known.get(key)
  if (!wave) {
    wave = read(projectId, rel)
    known.set(key, wave)
    wave.catch(() => known.delete(key))
    if (known.size > KEPT) known.delete(known.keys().next().value!)
  }
  return wave
}

async function read(projectId: string, rel: string): Promise<Wave> {
  const answer = await fetchAudio(projectId, rel)
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`)
  if (Number(answer.headers.get("content-length")) > MAX_WAVE_BYTES) {
    void answer.body?.cancel()
    throw new Error("too large")
  }
  const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await answer.arrayBuffer())
  const samples = buffer.getChannelData(0).slice()
  // Der lautere Kanal zählt. Gemittelt löschten sich gegenphasige Kanäle aus.
  for (let c = 1; c < buffer.numberOfChannels; c++) {
    const other = buffer.getChannelData(c)
    for (let i = 0; i < samples.length; i++) if (Math.abs(other[i]) > Math.abs(samples[i])) samples[i] = other[i]
  }
  return { duration: buffer.duration, samples }
}

/** Höchster Ausschlag je Spalte zwischen zwei Sekunden, 0 bis 1 */
export function peaks({ duration, samples }: Wave, from: number, to: number, count: number): number[] {
  const at = (column: number) => ((from + ((to - from) * column) / count) / duration) * samples.length
  return Array.from({ length: count }, (_, column) => {
    let most = 0
    const end = Math.min(samples.length, Math.max(at(column + 1), at(column) + 1))
    for (let i = Math.max(0, Math.floor(at(column))); i < end; i++) most = Math.max(most, Math.abs(samples[i]))
    return Math.min(1, most)
  })
}

/** Wellenform aus fertig entpacktem Klang in mehreren Stufen: Jeder Zoom findet eine, die zu seinen Pixeln passt. */
export interface WaveLevels {
  duration: number
  /** Werte je Sekunde in der feinsten Stufe */
  rate: number
  /** Höchster Ausschlag 0 bis 1, von Stufe zu Stufe um `FACTOR` gröber */
  levels: Float32Array[]
}
const BUCKET = 128
const FACTOR = 4
const SMALLEST = 64
/** So lange rechnet es am Stück, dann ist die Seite wieder dran. */
const SLICE_MS = 8
const breathe = () => new Promise<void>((go) => { setTimeout(go, 0) })

export async function waveLevels(buffer: Pick<AudioBuffer, "length" | "duration" | "sampleRate" | "numberOfChannels" | "getChannelData">, rest = breathe): Promise<WaveLevels> {
  const sides = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
  const base = new Float32Array(Math.ceil(buffer.length / BUCKET))
  let since = performance.now()
  for (let i = 0; i < base.length; i++) {
    if (i % 256 === 0 && performance.now() - since > SLICE_MS) {
      await rest()
      since = performance.now()
    }
    const end = Math.min(buffer.length, (i + 1) * BUCKET)
    let most = 0
    for (const side of sides) for (let k = i * BUCKET; k < end; k++) most = Math.max(most, Math.abs(side[k]))
    base[i] = Math.min(1, most)
  }
  const levels = [base]
  for (let last = base; last.length > SMALLEST; levels.push(last)) {
    const fine = last
    last = Float32Array.from({ length: Math.ceil(fine.length / FACTOR) }, (_, i) => fine.subarray(i * FACTOR, (i + 1) * FACTOR).reduce((m, v) => Math.max(m, v), 0))
  }
  return { duration: buffer.duration, rate: buffer.sampleRate / BUCKET, levels }
}

/** Höchster Ausschlag zwischen zwei Sekunden der Datei */
export function peakBetween({ rate, levels }: WaveLevels, from: number, to: number): number {
  let step = rate, level = 0
  while (level < levels.length - 1 && (to - from) * step >= 2 * FACTOR) { step /= FACTOR; level++ }
  const values = levels[level]
  let most = 0
  for (let i = Math.max(0, Math.floor(from * step)); i < Math.min(values.length, Math.max(Math.ceil(to * step), Math.floor(from * step) + 1)); i++) most = Math.max(most, values[i])
  return most
}
