// Was aus einem Auftrag zu rechnen ist: erst der Vorschlag, dann der Bereich, dann nur das, was darin zu hören ist. Dieselben
// Funktionen wie im Studio, damit beide dasselbe ergeben. Fehlt etwas Hörbares, wird es gemeldet und nie still weggelassen.
import { isArrangement, withArrangement } from "../edit/arrangement"
import { EditError } from "../edit/errors"
import { isMix, withMixProposal } from "../edit/mixProposal"
import { heardProposal } from "../edit/proposals"
import { limiterDelay } from "../engine/master"
import { audibleIds } from "../engine/strip"
import { exportRange, leanSong, type ExportRange } from "../studio/export/range"
import { playEnd } from "../studio/facts"
import type { AudioTrack, Song, Track } from "../types"
import type { Job } from "./job"
import type { AudibleProposal } from "./jobProposal"
import { RenderError } from "./renderError"

/** Ein längeres Stück bräuchte zu viel Speicher. */
export const MAX_RENDER_S = 600
/** Sekunden aus Ticks sind Kommazahlen: Genau 600 dürfen es sein. */
const TINY_S = 1e-6

/** Datei, ohne die es anders klänge. `at`: ihre Stelle im Song, wie er im Auftrag steht */
export interface Need {
  at: string
  kind: "bank" | "sound"
  id: string
}
export interface Plan {
  /** Mit Vorschlag und nur mit dem, was im Bereich zu hören ist */
  song: Song
  range: ExportRange
  /** So viele Werte kommt der Klang später: Der Limiter der Summe schaut voraus. */
  late: number
  needs: Need[]
}

export function planOf({ song: written, proposal, range: ticks, sampleRate, banks, sounds }: Job): Plan {
  const whole = proposal ? withAny(written, proposal) : written
  const range = playEnd(whole) > 0 ? exportRange(whole, ticks) : null
  if (!range) throw new RenderError("empty")
  if (range.to - range.from > MAX_RENDER_S + TINY_S) throw new RenderError("too_long", "range")
  const song = withSpareBanks(leanSong(whole, range), banks), needs = needsOf(song, written)
  for (const { at, kind, id } of needs) {
    if (kind === "bank" && !banks.has(id)) throw new RenderError("bank_missing", at)
    if (kind === "sound" && !sounds.has(id)) throw new RenderError("sound_missing", at)
  }
  return { song, range, late: song.master.limiter?.on ? limiterDelay(sampleRate) : 0, needs }
}

/** Wie „Anhören“ im Studio: Ist die Spur der vorgeschlagenen Noten stumm, wacht sie dafür auf. */
function withAny(song: Song, proposal: AudibleProposal): Song {
  try {
    return isArrangement(proposal) ? withArrangement(song, proposal) : isMix(proposal) ? withMixProposal(song, proposal) : heardProposal(song, proposal, false)
  } catch (e) {
    throw e instanceof EditError ? new RenderError("proposal_stale", e.code, e) : e
  }
}

/**
 * Auch eine Spur, die niemand hört, bekommt im Klangmotor eine Klangbank. Fehlt ihre eigene, tut es irgendeine: Seitenketten hören
 * auf ihre Noten, nicht auf ihren Klang.
 */
function withSpareBanks(song: Song, banks: Job["banks"]): Song {
  const audible = audibleIds(song.tracks, song.groups), [spare] = banks.keys()
  if (spare === undefined) return song
  return { ...song, tracks: song.tracks.map((t) => (
    t.kind !== "midi" || audible.has(t.id) || banks.has(t.instrument.soundfont) ? t : { ...t, instrument: { ...t.instrument, soundfont: spare } })) }
}

/** Klangbänke und Klänge des Songs, der gerechnet wird, mit ihrer Stelle in `written` */
function needsOf(song: Song, written: Song): Need[] {
  return song.tracks.flatMap((t): Need[] => {
    const index = written.tracks.findIndex((x) => x.id === t.id), own = written.tracks[index] as Track | undefined
    // Diese Spur bringt erst der Vorschlag mit.
    const at = own ? `song.tracks[${index}]` : "proposal"
    if (t.kind === "audio") return t.clips.map((c) => ({ at: own?.kind === "audio" ? `${at}.clips[${clipIndex(own, c)}]` : at, kind: "sound", id: c.source_rel }))
    const pads = Object.entries(t.pads ?? {}).flatMap(([pitch, pad]): Need[] => (pad ? [{ at: `${at}.pads[${pitch}]`, kind: "sound", id: pad.source_rel }] : []))
    return [{ at: own ? `${at}.instrument` : at, kind: "bank", id: t.instrument.soundfont }, ...pads]
  })
}

/** Ein neuer Ablauf teilt und vervielfacht Clips unter neuen IDs. Dann zählt der erste Clip der Spur mit derselben Datei. */
function clipIndex({ clips }: AudioTrack, { id, source_rel }: AudioTrack["clips"][number]): number {
  const same = clips.findIndex((c) => c.id === id && c.source_rel === source_rel)
  return same >= 0 ? same : clips.findIndex((c) => c.source_rel === source_rel)
}
