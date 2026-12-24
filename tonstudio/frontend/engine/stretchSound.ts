// Tempo eines Klangs ändern, ohne dass er höher oder tiefer wird. Rechnet in einem eigenen Worker, die Seite bleibt bedienbar.
import { stretchLibUrl, stretchWorkerUrl } from "../workletUrl"
import { EngineError } from "./errors"
import type { Stretch } from "./stretches"

/** So viel Klang vor und hinter dem Ausschnitt rechnet mit (Sekunden). Ohne ihn fehlte am Anfang Pegel. */
const MARGIN_S = 0.25
/** Mit den Voreinstellungen der Bibliothek liegen tiefe Töne bis 16 Cent daneben oder verlieren bei 0,5 bis 10 dB (gemessen). */
const CONFIG = { blockMs: 120, intervalMs: 15 }

/** So lange darf es höchstens dauern: gemessen sind 7 s für 5 Minuten. Ohne Grenze hielte ein stummer Worker auch das Abspielen auf. */
const patience = (seconds: number) => 60_000 + seconds * 1000

type Answer = { out: Float32Array<ArrayBuffer>[] } | { error: string }

export const stretchSound: Stretch = async (sound, from, to, tempo) => {
  const { sampleRate: rate, numberOfChannels } = sound
  const frames = Math.round(((to - from) / tempo) * rate)
  if (!(frames > 0 && tempo > 0)) throw new EngineError("stretch_unavailable")
  const first = Math.max(0, Math.floor((from - MARGIN_S) * rate)), last = Math.min(sound.length, Math.ceil((to + MARGIN_S) * rate))
  const channels = Array.from({ length: numberOfChannels }, (_, c) => sound.getChannelData(c).slice(first, last))
  const worker = new Worker(stretchWorkerUrl, { type: "module" })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const answer = await new Promise<Answer>((resolve) => {
      timer = setTimeout(() => resolve({ error: "timeout" }), patience(frames / rate))
      worker.onmessage = (e: MessageEvent<Answer>) => resolve(e.data)
      worker.onerror = (e) => { e.preventDefault(); resolve({ error: e.message }) }
      const lib = new URL(stretchLibUrl, location.href).href
      worker.postMessage({ lib, channels, rate, input: from - first / rate, frames, lead: (MARGIN_S / tempo) * rate, tempo, config: CONFIG }, channels.map((c) => c.buffer))
    })
    if ("error" in answer) throw new EngineError("stretch_unavailable", answer.error)
    const made = new AudioBuffer({ numberOfChannels, length: frames, sampleRate: rate })
    answer.out.forEach((data, c) => made.copyToChannel(data, c))
    return made
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}
