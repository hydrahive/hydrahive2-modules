// Wellenform einer Datei der Bibliothek. Nur zum Ansehen, deshalb grob abgetastet: Das spart Speicher bei langen Dateien.
import { audioUrl } from "../../api"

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
  const answer = await fetch(audioUrl(projectId, rel))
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
