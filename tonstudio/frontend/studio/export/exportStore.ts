// Export: was gerade läuft, was fertig ist, und der Ablauf für eine einzelne Datei. Das Paket steht in packageRun.ts. Anders als
// beim Produzieren rechnet der Browser: Geht die Seite zu, ist ein laufender Export weg.
import { create } from "zustand"
import { exportUrl, tonstudioApi } from "../../api"
import type { ExportFile } from "../../types"
import { usePlayer } from "../player"
import { useStudio } from "../store"
import { ExportError, type Asked, type ExportOptions, type Job, type Progress } from "./job"
import { adjust, loadFiles, rangeFor, renderMix } from "./mixdown"
import { runPackage } from "./packageRun"
import type { ExportRange } from "./range"
import { upload } from "./upload"

interface ExportState extends Progress {
  projectId: string
  /** `ExportError`, `EngineError` oder ein Fehler des Servers. Der Schritt ist dann `null`. */
  error: unknown
  asked: Asked | null
  /** Ergebnis bei `done` */
  file: ExportFile | null
  /** Alle Dateien des Projekts, neueste zuerst */
  files: ExportFile[]
}
const IDLE = { step: null, share: 0, error: null, missing: [], asked: null, report: null, stem: null, file: null }
export const useExport = create<ExportState>()(() => ({ ...IDLE, projectId: "", files: [] }))
const set = useExport.setState
const here = (projectId: string) => useExport.getState().projectId === projectId

let running: AbortController | null = null

/** Holt die Dateien des Projekts. Ein Export des vorigen Projekts bricht dabei ab. */
export async function openExport(projectId: string): Promise<void> {
  enter(projectId)
  const files = await tonstudioApi.exports(projectId)
  if (here(projectId)) set({ files })
}

function enter(projectId: string): void {
  if (here(projectId)) return
  cancelExport()
  set({ ...IDLE, projectId, files: [] })
}

/** Bricht ab, auch auf dem Server. Danach ist sofort ein neuer Export möglich. */
export function cancelExport(): void {
  running?.abort()
  running = null
  set(IDLE)
}

export async function removeExport(id: string): Promise<void> {
  const { projectId } = useExport.getState()
  await tonstudioApi.deleteExport(projectId, id)
  if (here(projectId)) set((s) => ({ files: s.files.filter((f) => f.export_id !== id) }))
}

export const downloadUrl = (id: string): string => exportUrl(useExport.getState().projectId, id)

/** Es zählt der Song, wie er jetzt in `useStudio` steht: ohne Klick, ohne den Mix, der beim Vergleichen nur zu hören ist. */
export const startExport = (options: ExportOptions): Promise<void> =>
  begin({ options, songId: useStudio.getState().song?.id, loop: usePlayer.getState().loop }, false)

/** Antwort auf die Rückfrage: genau dieselbe Bestellung, nur ohne die fehlenden Dateien. Zu große gehen nie, sonst fehlte etwas, das es gibt. */
export async function exportAnyway(): Promise<void> {
  const { asked } = useExport.getState()
  if (asked) await begin(asked, true)
}

// Die Rückfrage gilt dem Song, für den sie kam. Ein anderer hätte andere Lücken.
useStudio.subscribe(({ song }) => {
  const { asked, error } = useExport.getState()
  if (error instanceof ExportError && error.code === "missing" && asked?.songId !== song?.id) set(IDLE)
})

async function begin(asked: Asked, despiteMissing: boolean): Promise<void> {
  const { song, projectId } = useStudio.getState()
  if (running) return
  enter(projectId)
  const job = running = new AbortController()
  // Nach einem Abbruch darf dieser Lauf nichts mehr melden.
  const tell = (state: Partial<ExportState>) => { if (running === job) set(state) }
  set({ ...IDLE, step: "check", asked })
  try {
    if (!song) throw new ExportError("no_song")
    const file = await (asked.options.kind === "package" ? runPackage : runFile)({ ...asked, song, projectId, despiteMissing, signal: job.signal, tell })
    tell({ step: "done", share: 1, file, files: [file, ...useExport.getState().files.filter((f) => f.export_id !== file.export_id)] })
  } catch (error) {
    tell({ step: null, error })
  } finally {
    if (running === job) running = null
  }
}

async function runFile(job: Job): Promise<ExportFile> {
  const { song, projectId, options, signal, tell } = job, { name, format, bits, bitrate, sample_rate } = options
  const range = rangeFor(job)
  const { master, report } = await adjust(job, await play(job, range))
  tell({ step: "upload", share: 0, report })
  return upload({
    projectId, order: { song_id: song.id, name, format, bits, bitrate, sample_rate, frames: master.sides[0].length }, sides: master.sides, factor: master.factor, signal,
    onShare: (share) => tell({ share }), onConvert: () => tell({ step: "convert", share: 0 }),
  })
}

/** Eigene Funktion, damit der Vorrat an Dateien danach frei wird. */
const play = async (job: Job, range: ExportRange): Promise<Float32Array[]> => renderMix(job, range, await loadFiles(job, range))
