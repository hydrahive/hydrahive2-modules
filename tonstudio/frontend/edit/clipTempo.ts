// Tempo von Audio-Clips für die Bedienung: Schritte im Inspektor und Ziehen am Rand. Gedehnt wird in clips.ts.
import type { Song } from "../types"
import { chosenClips, isAudio, setClipTempo, type ClipIds } from "./clips"
import { continues, tempoOf } from "./clipTime"

/** Ändert das Tempo um `by` (0,01 ist ein Prozentpunkt). Verschiedene Tempi behalten ihren Abstand. */
export function stepClipTempo(song: Song, ids: ClipIds, by: number): Song {
  const groups = new Map<number, string[]>()
  for (const c of chosenClips(song, ids)) groups.set(tempoOf(c), [...(groups.get(tempoOf(c)) ?? []), c.id])
  return [...groups].reduce((s, [tempo, same]) => setClipTempo(s, same, tempo + by), song)
}

/**
 * Tempo, mit dem der Clip `id` an der Songstelle `end` endet. Sind nahtlose Teile davor mit ausgewählt, werden sie mitgedehnt,
 * gerechnet wird dann ab dem ersten. `null`: Den Clip gibt es nicht.
 */
export function tempoForEnd(song: Song, ids: ClipIds, id: string, end: number): number | null {
  const clips = song.tracks.filter(isAudio).find((t) => t.clips.some((c) => c.id === id))?.clips
  let first = clips?.find((c) => c.id === id)
  if (!clips || !first) return null
  const chosen = new Set(ids)
  let source = first.src_end - first.src_start
  for (const c of clips.filter((x) => chosen.has(x.id)).sort((a, b) => b.t_start - a.t_start)) {
    if (c === first || !continues(c, first)) continue
    source += c.src_end - c.src_start
    first = c
  }
  return source / Math.max(1e-6, end - first.t_start)
}
