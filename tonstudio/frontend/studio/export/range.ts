// Was in die Datei kommt: Bereich, Ausklang und die Dateien, die dafür nötig sind. Reine Funktionen.
import { tempoClock } from "../../core/time"
import { clipEnd } from "../../edit/clipTime"
import { AFTER_END_S } from "../../engine/padPlayer"
import { tailSeconds } from "../../engine/returns"
import { samplePeak } from "../../engine/truePeak"
import { activeChains } from "../../engine/sidechain"
import { audibleIds } from "../../engine/strip"
import type { Loop } from "../../engine/timeline"
import type { Song } from "../../types"
import { playEnd } from "../facts"

/** So viel mehr wird gerechnet, falls ein Becken, Klavier oder Sample nachklingt. Übrig bleibt davon nur, was noch zu hören ist. */
const SPARE_S = AFTER_END_S
/** Leiser als das ist der Ausklang zu Ende (−80 dB) */
const FAINT = 1e-4

export interface ExportRange {
  /** Sekunden im Song */
  from: number
  to: number
  /** Bis hierher bleibt alles stehen, auch Stille. Dahinter nur, solange es noch klingt. */
  keep: number
  /** Songende, fehlt beim Loop. Lange Samples blenden danach aus wie beim Abspielen. */
  end?: number
}

/** Ganzer Song mit Ausklang, mit `loop` genau dieser Bereich. `null`: Es gibt nichts. */
export function exportRange(song: Song, loop: Loop | null): ExportRange | null {
  const clock = tempoClock(song.tempo_map)
  if (loop) {
    const [from, to] = [clock.toSeconds(loop.from), clock.toSeconds(loop.to)]
    return to > from ? { from, to, keep: to } : null
  }
  const end = playEnd(song)
  if (end <= 0) return null
  // `tailSeconds` rechnet bis −60 dB, bis −80 dB dauert es ein Drittel länger.
  const tail = tailSeconds(song), at = clock.toSeconds(end), keep = at + tail
  return { from: 0, to: keep + tail / 3 + SPARE_S, keep, end: at }
}

/** Zahl der Werte je Kanal, die in die Datei kommen */
export function framesOf(sides: readonly Float32Array[], { from, keep }: ExportRange, sampleRate: number): number {
  const length = sides[0].length
  const step = Math.round(sampleRate / 100)
  let frames = length
  const least = Math.min(length, Math.round((keep - from) * sampleRate))
  while (frames > least && sides.every((s) => samplePeak(s, Math.max(least, frames - step), frames) < FAINT)) frames = Math.max(least, frames - step)
  return frames
}

/**
 * Derselbe Song nur mit den Dateien, die im Bereich zu hören sind oder eine Seitenkette auslösen. Launchpad-Plätze stehen nie
 * im Render. So belegt nichts Speicher, was am Ergebnis nichts ändert, und niemand wird vor etwas gewarnt, das keiner hört.
 */
export function leanSong(song: Song, { from, to }: ExportRange): Song {
  const audible = audibleIds(song.tracks, song.groups)
  const sources = new Set(activeChains(song).map((x) => x.source.id))
  return { ...song, tracks: song.tracks.map((t) => {
    const used = audible.has(t.id) || sources.has(t.id)
    // Auch ein stummer Auslöser behält seine Samples: Sie lösen anders aus als Noten.
    if (t.kind === "midi") return t.pads && !used ? { ...t, pads: undefined } : t
    return { ...t, slots: undefined, clips: used ? t.clips.filter((c) => c.t_start < to && clipEnd(c) > from) : [] }
  }) }
}
