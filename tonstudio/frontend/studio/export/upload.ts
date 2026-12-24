// Schickt fertigen Klang in Stücken zum Server und lässt ihn dort umwandeln, einzeln oder als Teil eines Pakets. Umgerechnet wird jedes Stück erst, wenn es dran ist.
import { putExportPart, tonstudioApi } from "../../api"
import { unlessAborted } from "../../engine/offlineFrame"
import { FRAME_BYTES, pcm24 } from "../../engine/pcm24"
import type { ExportFile, ExportOrder } from "../../types"

/** Pausen vor der ersten, zweiten und dritten Wiederholung */
const RETRY_MS = [1000, 2000, 4000]
/** Pause, bevor nach einem Verbindungsabbruch wieder nach der Umwandlung gefragt wird */
const AGAIN_MS = 3000
/** So viele Fragen dürfen gleich hintereinander scheitern, rund zwei Minuten ohne Verbindung */
const LOST = 40
/** Kam die Antwort so spät nicht, hat der Server gearbeitet und nur der Weg dorthin aufgegeben. Das zählt nicht als gescheitert. */
const WORKED_MS = 10_000

/** Antwort des Servers, die kein Erfolg war */
export class HttpError extends Error {
  readonly status: number
  readonly code?: string
  /** Angaben zum Fehler, sie stehen im Satz dazu */
  readonly params?: object
  constructor(status: number, code?: string, params?: object) {
    super(code ?? `HTTP ${status}`)
    this.status = status
    this.code = code
    this.params = params
  }
}

const status = (e: unknown): number | undefined => (e as { status?: number } | null)?.status
/** Keine Verbindung (`fetch` wirft TypeError) oder ein Server, der gerade nicht kann. Alles andere bliebe auch beim nächsten Mal falsch. */
const passing = (e: unknown): boolean => e instanceof TypeError || [408, 429, 502, 503, 504].includes(status(e) ?? 0)

export const pause = (ms: number, signal: AbortSignal): Promise<void> => {
  let timer: ReturnType<typeof setTimeout>
  return unlessAborted(new Promise<void>((go) => { timer = setTimeout(go, ms) }), signal).finally(() => clearTimeout(timer))
}

/** Klang, der in Stücken zum Server geht */
export interface Sound {
  partBytes: number
  /** Werte je Kanal */
  frames: number
  sides: readonly Float32Array[]
  factor: number
  signal: AbortSignal
  /** Anteil, der angekommen ist */
  onShare: (share: number) => void
}

export interface Upload extends Pick<Sound, "sides" | "factor" | "signal" | "onShare"> {
  projectId: string
  order: ExportOrder
  /** Alles ist oben, der Server wandelt um */
  onConvert: () => void
}

/** Ein einzelner Export, vom Anlegen bis zur fertigen Datei */
export async function upload({ projectId, order, onConvert, ...sound }: Upload): Promise<ExportFile> {
  const { signal } = sound
  signal.throwIfAborted()
  // Nicht abbrechen: Ohne die Kennung bliebe der Export dort liegen.
  const { export_id, part_bytes } = await tonstudioApi.createExport(projectId, order)
  return discardOnFailure(projectId, export_id, async (finishing) => {
    await sendSound((n, data) => putExportPart(projectId, export_id, n, data, signal), { ...sound, partBytes: part_bytes, frames: order.frames })
    finishing()
    onConvert()
    return finish(() => tonstudioApi.finishExport(projectId, export_id), signal)
  })
}

/**
 * Bei Abbruch und Fehlern verschwindet der angefangene Export auch auf dem Server. Ist nach `finishing` nur die Verbindung weg,
 * bleibt er: Die Datei steht dann später in der Liste.
 */
export async function discardOnFailure<T>(
  projectId: string, id: string, work: (finishing: () => void) => Promise<T>, discard: (projectId: string, id: string) => Promise<unknown> = tonstudioApi.deleteExport,
): Promise<T> {
  let done = false
  try {
    return await work(() => { done = true })
  } catch (e) {
    if (!done || !passing(e)) void discard(projectId, id).catch(() => undefined)
    throw e
  }
}

export async function sendSound(put: (n: number, data: Uint8Array<ArrayBuffer>) => Promise<Response>, { partBytes, frames, sides, factor, signal, onShare }: Sound): Promise<void> {
  if (!(partBytes > 0)) throw new Error("part_bytes")
  const total = frames * FRAME_BYTES
  for (let n = 0; n * partBytes < total; n++) {
    const to = Math.min(total, (n + 1) * partBytes), data = pcm24(sides, n * partBytes, to, factor)
    await send(() => put(n, data), signal)
    onShare(to / total)
  }
}

/** Eine Anfrage, die bei kurzen Störungen noch dreimal losgeht */
export async function send(put: () => Promise<Response>, signal: AbortSignal): Promise<void> {
  for (let tries = 0; ; tries++) {
    signal.throwIfAborted()
    try {
      const res = await put()
      if (res.ok) return
      const { detail } = await res.json().catch(() => ({})) as { detail?: { code?: string; params?: object } }
      throw new HttpError(res.status, detail?.code, detail?.params)
    } catch (e) {
      signal.throwIfAborted()
      if (!passing(e) || tries >= RETRY_MS.length) throw e
    }
    await pause(RETRY_MS[tries], signal)
  }
}

/** Umwandeln dauert. Reißt dabei die Verbindung, arbeitet der Server weiter, und dieselbe Frage wartet wieder auf dieselbe Umwandlung. */
export async function finish<T>(ask: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()          // sonst finge der Server nach einem Abbruch noch an
  return unlessAborted(askAgain(ask, signal), signal)
}

async function askAgain<T>(ask: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let failed = 0; ;) {
    const asked = Date.now()
    try {
      return await ask()
    } catch (e) {
      failed = Date.now() - asked > WORKED_MS ? 0 : failed + 1
      if (!passing(e) || failed >= LOST) throw e
    }
    await pause(AGAIN_MS, signal)
  }
}
