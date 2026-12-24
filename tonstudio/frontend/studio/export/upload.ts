// Schickt fertigen Klang in Stücken zum Server und lässt ihn dort umwandeln. Umgerechnet wird jedes Stück erst, wenn es dran ist.
import { putExportPart, tonstudioApi } from "../../api"
import { unlessAborted } from "../../engine/offlineFrame"
import { FRAME_BYTES, pcm24 } from "../../engine/pcm24"
import type { ExportFile, ExportOrder } from "../../types"

/** Pausen vor der ersten, zweiten und dritten Wiederholung */
const RETRY_MS = [1000, 2000, 4000]
/** So oft und so lange wird nach einem Verbindungsabbruch nachgesehen, ob die Datei trotzdem fertig wurde */
const LOOKS = 10
const LOOK_MS = 3000

/** Antwort des Servers, die kein Erfolg war */
export class HttpError extends Error {
  readonly status: number
  readonly code?: string
  constructor(status: number, code?: string) {
    super(code ?? `HTTP ${status}`)
    this.status = status
    this.code = code
  }
}

const status = (e: unknown): number | undefined => (e as { status?: number } | null)?.status
/** Keine Verbindung (`fetch` wirft TypeError) oder ein Server, der gerade nicht kann. Alles andere bliebe auch beim nächsten Mal falsch. */
const passing = (e: unknown): boolean => e instanceof TypeError || [408, 429, 502, 503, 504].includes(status(e) ?? 0)

export const pause = (ms: number, signal: AbortSignal): Promise<void> => {
  let timer: ReturnType<typeof setTimeout>
  return unlessAborted(new Promise<void>((go) => { timer = setTimeout(go, ms) }), signal).finally(() => clearTimeout(timer))
}

export interface Upload {
  projectId: string
  order: ExportOrder
  sides: readonly Float32Array[]
  factor: number
  signal: AbortSignal
  /** Anteil, der angekommen ist */
  onShare: (share: number) => void
  /** Alles ist oben, der Server wandelt um */
  onConvert: () => void
}

/** Bei Abbruch und Fehlern verschwindet der angefangene Export auch auf dem Server. */
export async function upload({ projectId, order, sides, factor, signal, onShare, onConvert }: Upload): Promise<ExportFile> {
  signal.throwIfAborted()
  // Nicht abbrechen: Ohne die Kennung bliebe der Export dort liegen.
  const { export_id, part_bytes } = await tonstudioApi.createExport(projectId, order)
  try {
    if (!(part_bytes > 0)) throw new Error("part_bytes")
    const total = order.frames * FRAME_BYTES
    for (let n = 0; n * part_bytes < total; n++) {
      const to = Math.min(total, (n + 1) * part_bytes)
      await sendPart(projectId, export_id, n, pcm24(sides, n * part_bytes, to, factor), signal)
      onShare(to / total)
    }
    onConvert()
    return await unlessAborted(finish(projectId, export_id, signal), signal)
  } catch (e) {
    void tonstudioApi.deleteExport(projectId, export_id).catch(() => undefined)
    throw e
  }
}

async function sendPart(projectId: string, id: string, n: number, data: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<void> {
  for (let tries = 0; ; tries++) {
    signal.throwIfAborted()
    try {
      const res = await putExportPart(projectId, id, n, data, signal)
      if (res.ok) return
      const { detail } = await res.json().catch(() => ({})) as { detail?: { code?: string } }
      throw new HttpError(res.status, detail?.code)
    } catch (e) {
      signal.throwIfAborted()
      if (!passing(e) || tries >= RETRY_MS.length) throw e
    }
    await pause(RETRY_MS[tries], signal)
  }
}

/** Umwandeln dauert. Reißt dabei die Verbindung, arbeitet der Server weiter, und die Datei steht später in der Liste. */
async function finish(projectId: string, id: string, signal: AbortSignal): Promise<ExportFile> {
  try {
    return await tonstudioApi.finishExport(projectId, id)
  } catch (e) {
    if (!passing(e)) throw e
    for (let i = 0; i < LOOKS; i++) {
      await pause(LOOK_MS, signal)
      const done = (await tonstudioApi.exports(projectId).catch(() => [])).find((x) => x.export_id === id)
      if (done) return done
    }
    throw e
  }
}
