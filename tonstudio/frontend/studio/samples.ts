// Samples des offenen Projekts. Wiedergabe und Einfrieren teilen sich einen Speicher, jede Datei wird einmal dekodiert.
import { audioUrl } from "../api"
import { EngineError } from "../engine/errors"
import { decoder, MAX_SAMPLE_BYTES, SampleStore } from "../engine/samples"
import { useStudio } from "./store"

let store: { projectId: string; rate: number; samples: SampleStore } | null = null

export function samplesFor(projectId: string, rate: number): SampleStore {
  if (store?.projectId !== projectId || store.rate !== rate) {
    store = { projectId, rate, samples: new SampleStore((source) => fetchSample(projectId, source), decoder(rate)) }
  }
  return store.samples
}

async function fetchSample(projectId: string, source: string): Promise<ArrayBuffer> {
  const stop = new AbortController()
  const res = await fetch(audioUrl(projectId, source), { signal: stop.signal })
  if (res.ok && Number(res.headers.get("content-length") ?? 0) <= MAX_SAMPLE_BYTES) return res.arrayBuffer()
  stop.abort()
  throw res.ok ? new EngineError("sample_too_large") : new Error(`HTTP ${res.status}`)
}

useStudio.subscribe((now) => {
  if (!now.song || now.projectId !== store?.projectId) store = null
})
