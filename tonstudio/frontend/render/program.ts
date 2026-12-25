// Ablauf des Render-Programms: Auftrag lesen, Klänge holen, rechnen, schreiben, antworten.
import { EngineError } from "../engine/errors"
import { lengthOf, renderOffline } from "../engine/offline"
import { SampleStore } from "../engine/samples"
import { stretchSound } from "../engine/stretchSound"
import type { Song } from "../types"
import { withWebAudio } from "./audio/realm"
import { readBank, readSound, writeSound } from "./files"
import { MAX_JOB_BYTES, needs, parseJob, type Job } from "./job"
import { asRenderError, RenderError, type RenderErrorCode } from "./renderError"
import { withStretchWorker } from "./stretchWorker"
import { setWorkletPaths } from "./workletPaths"

/** Alle Klänge zusammen, entpackt und gedehnt */
export const MAX_SOUND_BYTES = 1024 * 1024 * 1024

export type Answer =
  | { ok: true; frames: number; peak: number }
  | { ok: false; error: RenderErrorCode; at?: string }

/** `failed` bekommt den ganzen Fehler. Er kann Texte und Pfade enthalten und gehört nicht in die Antwort. */
export async function answer(input: AsyncIterable<Uint8Array>, failed: (error: RenderError) => void = () => {}): Promise<Answer> {
  try {
    const job = parseJob(await readJob(input))
    return { ok: true, ...(await renderJob(job)) }
  } catch (e) {
    const error = asRenderError(e)
    failed(error)
    return { ok: false, error: error.code, ...(error.at !== undefined && { at: error.at }) }
  }
}

async function readJob(input: AsyncIterable<Uint8Array>): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of input) {
    size += part.length
    if (size > MAX_JOB_BYTES) throw new RenderError("job_too_large")
    parts.push(part)
  }
  return Buffer.concat(parts).toString("utf8")
}

export async function renderJob(job: Job): Promise<{ frames: number; peak: number }> {
  const { song, range, output, banks } = job, places = needs(song)
  const placeOf = (kind: "bank" | "sound", id: string) => places.find((p) => p.kind === kind && p.id === id)?.at ?? kind
  setWorkletPaths(job.worklets)
  const loadBank = async (id: string): Promise<ArrayBuffer> => {
    const fd = banks.get(id)
    if (fd === undefined) throw new RenderError("bank_missing", placeOf("bank", id))
    return readBank(fd, placeOf("bank", id))
  }
  const sound = await withStretchWorker(() => withWebAudio(async () => {
    const samples = storeOf(job, (id) => placeOf("sound", id))
    await complete(samples, song)
    return renderOffline(song, range, loadBank, undefined, samples)
  }))
  const frames = lengthOf(range)
  if (sound.length !== frames) throw new RenderError("render_failed", "output")
  return { frames, peak: writeSound(output, sound) }
}

/** Vorrat an Klängen. „Datei“ ist hier nur eine Nummer: Die Werte liest erst `decode`, sonst lägen sie zweimal im Speicher. */
function storeOf({ sounds, range }: Job, placeOf: (source: string) => string): SampleStore {
  const names = [...sounds.keys()]
  const read = async (source: string) => Uint32Array.of(names.indexOf(source)).buffer
  const decode = async (data: ArrayBuffer, room: number) => {
    const source = names[new Uint32Array(data)[0]], file = sounds.get(source)
    if (!file) throw new RenderError("sound_missing", placeOf(source))
    if (file.frames * file.channels * 4 > room) throw new EngineError("sample_too_large")
    return readSound(file, range.sampleRate, placeOf(source)) as unknown as AudioBuffer
  }
  return new SampleStore(read, decode, MAX_SOUND_BYTES, stretchSound)
}

/** Der Klangmotor ersetzt Fehlendes durch Stille oder die Klangbank. Hier ist es ein Fehler. */
async function complete(samples: SampleStore, song: Song): Promise<void> {
  const [first] = await samples.missing(song)
  if (first) throw asRenderError(first.error, needs(song).find((p) => p.kind === "sound" && p.id === first.source)?.at)
}
