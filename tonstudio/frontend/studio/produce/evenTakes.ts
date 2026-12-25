// Um wie viel dB lauter oder leiser eine Fassung oder die Skizze beim Vergleichen klingt, damit alle gleich laut sind. Reine Funktion.
import { evenLevels, type SoundLevel } from "../../core/evenLevels"
import { takeTrack } from "../../edit/takes"
import type { Comparison } from "../../engine/comparison"
import type { ProduceJob, Song } from "../../types"

export interface Heard {
  /** Um diese Fassung geht es, auch wenn gerade die Skizze klingt. */
  job: ProduceJob
  /** Spur der Fassung, `null`: die eigene Skizze */
  trackId: string | null
}

const louder = ({ loudness, truePeakDb }: SoundLevel, db: number): SoundLevel => ({ loudness: loudness + db, truePeakDb: truePeakDb + db })

/**
 * Verglichen werden alle gemessenen Fassungen im Song samt ihren Skizzen. Die Vorlagen-Datei wurde vor dem Hochladen ausgesteuert:
 * Live ist die Skizze um `template_gain_db` leiser. `null`: Eine Angabe fehlt, dann lässt sich nichts ausgleichen.
 */
export function trimOf(song: Song, jobs: readonly ProduceJob[], results: Readonly<Record<string, Comparison>>, { job, trackId }: Heard): number | null {
  const names: string[] = [], levels: SoundLevel[] = []
  const add = (name: string, level: SoundLevel) => { if (!names.includes(name)) { names.push(name); levels.push(level) } }
  const sketchOf = (j: ProduceJob) => `sketch ${j.template_rel} ${j.template_gain_db}`
  const master = song.master.gain_db
  for (const j of jobs) {
    const found = results[j.job_id], id = takeTrack(song, j), track = song.tracks.find((t) => t.id === id)
    if (!found || track?.kind !== "audio" || j.template_gain_db == null) continue
    const clip = track.clips.find((c) => c.source_rel === j.result?.source_rel), group = song.groups?.find((g) => g.id === track.group)
    add(`take ${j.job_id}`, louder(found.take, master + track.gain_db + (clip?.gain_db ?? 0) + (group?.gain_db ?? 0)))
    add(sketchOf(j), louder(found.template, master - j.template_gain_db))
  }
  const at = names.indexOf(trackId === null ? sketchOf(job) : `take ${job.job_id}`)
  return at < 0 || !Number.isFinite(levels[at].loudness) ? null : evenLevels(levels)[at]
}
