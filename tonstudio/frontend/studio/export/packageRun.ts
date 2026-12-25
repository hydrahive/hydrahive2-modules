// Export-Paket (SPEC.md §5.3): erst der Mix, dann eine Einzelspur nach der anderen, zum Schluss die Noten. Was oben ist, gibt der
// Browser gleich frei: Der Mix ist weg, bevor die Einzelspuren rechnen.
import { putPackagePart, putPackageScore, tonstudioApi } from "../../api"
import { planStems, type StemPlan } from "../../engine/stemPlan"
import { renderStems } from "../../engine/stems"
import { samplePeak } from "../../engine/truePeak"
import { songToMidi } from "../../midi/fromSong"
import type { ExportFile, Song } from "../../types"
import { bankLoader } from "../player"
import type { ExportReport, Job, StemAt } from "./job"
import { adjust, loadFiles, rangeFor, renderMix, type Loaded } from "./mixdown"
import { lyricsToExport } from "../lyrics/lyricsStore"
import { packageInfo } from "./packageInfo"
import type { ExportRange } from "./range"
import { discardOnFailure, finish, send, sendSound } from "./upload"

interface Begun {
  id: string
  partBytes: number
  frames: number
  report: ExportReport
}

export async function runPackage(job: Job): Promise<ExportFile> {
  const { song, projectId, options, signal, tell } = job
  const range = rangeFor(job)
  // Die Dateien bleiben bis zu den Einzelspuren: Ein zweites Laden könnte scheitern, und eine Spur wäre still.
  const files = await loadFiles(job, range)
  // Schon hier: Lassen sich die Noten nicht schreiben, hat noch nichts gerechnet.
  const score = scoreOf(song, options.range === "loop" ? job.loop : null)
  const plans = planStems(files.lean)
  const { id, partBytes, frames, report } = await sendMix(job, range, files, plans)

  return discardOnFailure(projectId, id, async (finishing) => {
    const clipped = await sendStems(job, range, files, plans, { id, partBytes, frames })
    if (score) await send(() => putPackageScore(projectId, id, score, signal), signal)
    finishing()
    tell({ step: "convert", share: 0, stem: null, report: { ...report, stems: { count: plans.length, clipped } } })
    return finish(() => tonstudioApi.finishPackage(projectId, id), signal)
  })
}

/** Alle MIDI-Spuren im Bereich, auch stumme, wie bei „MIDI sichern“. `null`: Es gibt keine. */
const scoreOf = (song: Song, loop: Job["loop"]): ArrayBuffer | null =>
  song.tracks.some((t) => t.kind === "midi") ? songToMidi(song, loop ? { from: loop.from, to: loop.to } : {}) : null

/** Rendert den Mix, legt das Paket an und lädt ihn hoch. Eigene Funktion, damit sein Klang danach frei wird. */
async function sendMix(job: Job, range: ExportRange, files: Loaded, plans: readonly StemPlan[]): Promise<Begun> {
  const { song, projectId, signal, tell } = job, { name, format, bits, sample_rate } = job.options
  const words = await lyricsToExport(projectId, song.id)          // vor dem Rechnen: Scheitert es, ist noch keine Zeit verloren
  const { master, report } = await adjust(job, await renderMix(job, range, files))
  const frames = master.sides[0].length
  tell({ step: "upload", share: 0, report })
  signal.throwIfAborted()
  const info = packageInfo(song, range, frames / sample_rate, master.levels.loudness, plans, words)
  // Nicht abbrechen: Ohne die Kennung bliebe das Paket dort liegen.
  const { export_id: id, part_bytes: partBytes } = await tonstudioApi.createPackage(projectId, { ...info, name, audio: format === "flac" ? "flac" : "wav", bits, sample_rate, frames })
  await discardOnFailure(projectId, id, () => sendSound((n, data) => putPackagePart(projectId, id, 0, n, data, signal), {
    partBytes, frames, sides: master.sides, factor: master.factor, signal, onShare: (share) => tell({ share }),
  }))
  return { id, partBytes, frames, report }
}

/** Rendert die Einzelspuren und schickt jede sofort weg. Liefert die, die über 0 dB gehen. */
async function sendStems(job: Job, range: ExportRange, { lean, samples }: Loaded, plans: readonly StemPlan[], { id, partBytes, frames }: Omit<Begun, "report">): Promise<StemAt[]> {
  const { projectId, options, signal, tell } = job
  const at = (i: number): StemAt => ({ name: plans[i].name, n: i + 1, of: plans.length })
  const clipped: StemAt[] = []
  // Rechnen und Hochladen wechseln sich ab und zählen je zur Hälfte. Beide steigen nur, also steigt auch der Balken nur.
  let rendered = 0, sent = 0
  const share = () => tell({ share: (rendered + sent / plans.length) / 2 })
  tell({ step: "stems", share: 0, stem: at(0) })
  await renderStems(lean, { from: range.from, to: range.to, sampleRate: options.sample_rate, end: range.end }, bankLoader(projectId), async ({ index, sides }) => {
    tell({ stem: at(index) })
    if (sides.some((side) => samplePeak(side) > 1)) clipped.push(at(index))
    await sendSound((n, data) => putPackagePart(projectId, id, index + 1, n, data, signal), {
      partBytes, frames, sides, factor: 1, signal, onShare: (part) => { sent = index + part; share() },
    })
    if (index + 1 < plans.length) tell({ stem: at(index + 1) })
  }, { samples, signal, frames, progress: (part) => { rendered = part; share() } })
  return clipped
}
