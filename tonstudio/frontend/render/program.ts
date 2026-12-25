// Ablauf des Render-Programms: Auftrag lesen, Klänge holen, rechnen, schreiben, antworten.
import { EngineError } from "../engine/errors"
import { lengthOf, renderOffline } from "../engine/offline"
import { SampleStore } from "../engine/samples"
import { stretchSound } from "../engine/stretchSound"
import { framesOf } from "../studio/export/range"
import { withWebAudio } from "./audio/realm"
import { readBank, readSound, writeSound } from "./files"
import { MAX_JOB_BYTES, parseJob, type Job } from "./job"
import { planOf, type Plan } from "./plan"
import { asRenderError, RenderError, type RenderErrorCode } from "./renderError"
import { withStretchWorker } from "./stretchWorker"
import { setWorkletPaths } from "./workletPaths"

/** Alle Klänge zusammen, entpackt und gedehnt */
export const MAX_SOUND_BYTES = 1024 * 1024 * 1024

/** Leiser ist nur Stille (−80 dB), wie beim Export. */
const SILENT = 1e-4

export interface Rendered {
  frames: number
  seconds: number
  /** 1 ist Vollaussteuerung, der Mix darf darüber liegen. */
  peak: number
  silent: boolean
}
export type Answer =
  | { ok: true } & Rendered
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

export async function renderJob(job: Job): Promise<Rendered> {
  const { output, banks, sampleRate } = job, plan = planOf(job), { song, range, late } = plan
  const placeOf = (kind: "bank" | "sound", id: string) => plan.needs.find((n) => n.kind === kind && n.id === id)?.at ?? kind
  setWorkletPaths(job.worklets)
  const loadBank = async (id: string): Promise<ArrayBuffer> => {
    const fd = banks.get(id)
    if (fd === undefined) throw new RenderError("bank_missing", placeOf("bank", id))
    return readBank(fd, placeOf("bank", id))
  }
  // Der Limiter gibt alles etwas später aus. Ein Bereich begänne sonst mit einer Lücke und verlöre sein Ende, siehe `renderMix`.
  const span = { from: range.from, to: range.to + late / sampleRate, sampleRate, end: range.end }
  const sound = await withStretchWorker(() => withWebAudio(async () => {
    const samples = storeOf(job, (id) => placeOf("sound", id))
    await complete(samples, plan, placeOf)
    return renderOffline(song, span, loadBank, undefined, samples)
  }))
  if (sound.length !== lengthOf(span)) throw new RenderError("render_failed", "output")
  const sides = [0, 1].map((side) => sound.getChannelData(side).subarray(late)), frames = framesOf(sides, range, sampleRate)
  const peak = writeSound(output, { length: frames, getChannelData: (side) => sides[side] })
  return { frames, seconds: frames / sampleRate, peak, silent: peak < SILENT }
}

/** Vorrat an Klängen. „Datei“ ist hier nur eine Nummer: Die Werte liest erst `decode`, sonst lägen sie zweimal im Speicher. */
function storeOf({ sounds, sampleRate }: Job, placeOf: (source: string) => string): SampleStore {
  const names = [...sounds.keys()]
  const read = async (source: string) => Uint32Array.of(names.indexOf(source)).buffer
  const decode = async (data: ArrayBuffer, room: number) => {
    const source = names[new Uint32Array(data)[0]], file = sounds.get(source)
    if (!file) throw new RenderError("sound_missing", placeOf(source))
    if (file.frames * file.channels * 4 > room) throw new EngineError("sample_too_large")
    return readSound(file, sampleRate, placeOf(source)) as unknown as AudioBuffer
  }
  return new SampleStore(read, decode, MAX_SOUND_BYTES, stretchSound)
}

/** Der Klangmotor ersetzt Fehlendes durch Stille oder die Klangbank. Hier ist es ein Fehler. */
async function complete(samples: SampleStore, { song }: Plan, placeOf: (kind: "sound", id: string) => string): Promise<void> {
  const [first] = await samples.missing(song)
  if (first) throw asRenderError(first.error, placeOf("sound", first.source))
}
