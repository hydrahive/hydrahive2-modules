import { fetchAudio } from "../../api"
import { decoder } from "../../engine/samples"

/** Datei des Projekts als Klang in der Abtastrate `rate` */
export async function loadSound(projectId: string, rel: string, rate: number, signal?: AbortSignal): Promise<AudioBuffer> {
  const res = await fetchAudio(projectId, rel, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return decoder(rate)(await res.arrayBuffer())
}
