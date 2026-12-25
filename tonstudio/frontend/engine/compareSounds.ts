// Vergleicht eine Fassung mit ihrer Vorlage, ohne die Seite aufzuhalten.
import type { Comparison } from "./comparison"

/** Eigene Datei statt `blob:`, siehe ticker.ts */
const openWorker = () => new Worker(new URL("./compareWorker.ts", import.meta.url), { type: "module" })

/** So lange darf es höchstens dauern. Ohne Grenze wartete die Seite auf einen stummen Worker ewig. */
const patience = (seconds: number) => 60_000 + seconds * 1000

const copy = (sound: AudioBuffer) => Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c).slice())

/** Beide Klänge brauchen dieselbe Abtastrate. `signal` bricht sofort ab, der Aufruf scheitert dann mit dessen Grund. */
export async function compareSounds(template: AudioBuffer, take: AudioBuffer, signal?: AbortSignal, open: () => Worker = openWorker): Promise<Comparison> {
  signal?.throwIfAborted()
  if (template.sampleRate !== take.sampleRate) throw new Error("compare: different sample rates")
  const worker = open()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  try {
    return await new Promise<Comparison>((resolve, reject) => {
      cancel = () => reject(signal?.reason)
      signal?.addEventListener("abort", cancel)
      timer = setTimeout(() => reject(new Error("compare: timeout")), patience(template.duration + take.duration))
      worker.onmessage = (e: MessageEvent<Comparison>) => resolve(e.data)
      worker.onerror = (e) => { e.preventDefault(); reject(new Error(`compare: ${e.message || "worker unavailable"}`)) }
      const sides = [copy(template), copy(take)]
      worker.postMessage({ template: sides[0], take: sides[1], rate: template.sampleRate }, sides.flat().map((side) => side.buffer))
    })
  } finally {
    clearTimeout(timer)
    if (cancel) signal?.removeEventListener("abort", cancel)
    worker.terminate()
  }
}
