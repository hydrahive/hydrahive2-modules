// Audio-Loops auf den Plätzen A bis H einer Audiospur als reine Funktionen für `useStudio.change`, Regeln wie in pads.ts:
// Ändert sich nichts, kommt derselbe Song zurück. Zahlen außerhalb der Grenzen gelten als die nächste erlaubte, unbrauchbare
// Angaben (keine Zahl, Ende vor Anfang, unbekannter Platz, leere Quelle) ändern nichts.
import { barAt } from "../core/bars"
import { PPQ, tempoClock } from "../core/time"
import type { AudioLoop, AudioTrack, SlotName, Song, Track } from "../types"
import { SLOTS } from "./limits"
import { PAD_GAIN_MAX, PAD_GAIN_MIN } from "./pads"
import { clamp } from "./parts"

/** Grenzen aus backend/song_model_loop.py */
export const LOOP_BARS_MAX = 256
const MAX_SOURCE = 500
/** Weicht die Länge um mehr als diesen Teil von den Takten ab, passt die Wiedergabe das Tempo des Loops nicht an. */
export const LOOP_STRETCH = 0.25
/** So nah an ganzen Takten gilt die Länge als gewollt */
const EXACT = 0.02

/** Ein Loop, wie er in der Bibliothek liegt: ganz und unverändert laut */
export const newLoop = (source_rel: string, bars: number): AudioLoop => ({ source_rel, start_s: 0, end_s: null, bars, gain_db: 0 })

const isSlot = (slot: string): slot is SlotName => (SLOTS as readonly string[]).includes(slot)
const round = (value: number, steps: number) => Math.round(value * steps) / steps || 0      // nie −0
const FIELDS = ["source_rel", "start_s", "end_s", "bars", "gain_db"] as const

export const loopOn = (track: Track | undefined, slot: SlotName): AudioLoop | undefined =>
  track?.kind === "audio" && isSlot(slot) ? track.slots?.[slot] : undefined

/** Derselbe Loop mit erlaubten, gerundeten Werten: Millisekunden, ganze Takte, Zehntel-Dezibel. `null`: unbrauchbar */
function allowed({ source_rel, start_s, end_s, bars, gain_db }: AudioLoop): AudioLoop | null {
  if (!source_rel || [...source_rel].length > MAX_SOURCE || ![start_s, end_s ?? 0, bars, gain_db].every(Number.isFinite)) return null
  const start = round(Math.max(0, start_s), 1000)
  const end = end_s === null ? null : round(end_s, 1000)
  if (end !== null && end <= start) return null
  return { source_rel, start_s: start, end_s: end, bars: clamp(Math.round(bars), 1, LOOP_BARS_MAX), gain_db: round(clamp(gain_db, PAD_GAIN_MIN, PAD_GAIN_MAX), 10) }
}

const audioTrack = (song: Song, id: string) => song.tracks.find((t): t is AudioTrack => t.id === id && t.kind === "audio")
const swap = (song: Song, track: AudioTrack, next: AudioTrack): Song => ({ ...song, tracks: song.tracks.map((t) => (t === track ? next : t)) })

/** Legt einen Loop auf einen Platz und ersetzt, was dort liegt. */
export function putLoop(song: Song, trackId: string, slot: SlotName, loop: AudioLoop): Song {
  const track = audioTrack(song, trackId)
  const next = allowed(loop)
  if (!track || !isSlot(slot) || !next) return song
  const old = track.slots?.[slot]
  if (old && FIELDS.every((f) => old[f] === next[f])) return song
  const all = { ...track.slots, [slot]: next }
  // Immer in der Reihenfolge A bis H
  return swap(song, track, { ...track, slots: Object.fromEntries(SLOTS.filter((s) => all[s] !== undefined).map((s) => [s, all[s]])) })
}

/** Ändert einzelne Einstellungen. Ein leerer Platz bleibt leer. */
export function changeLoop(song: Song, trackId: string, slot: SlotName, part: Partial<AudioLoop>): Song {
  const old = loopOn(audioTrack(song, trackId), slot)
  return old ? putLoop(song, trackId, slot, { ...old, ...part }) : song
}

/** Leert einen Platz. Mit dem letzten verschwindet auch das Feld. */
export function clearLoop(song: Song, trackId: string, slot: SlotName): Song {
  const track = audioTrack(song, trackId)
  if (!track?.slots || !loopOn(track, slot)) return song
  const { slots: { [slot]: _, ...left }, ...rest } = track
  return swap(song, track, Object.keys(left).length > 0 ? { ...rest, slots: left } : rest)
}

/**
 * Vorschlag für `bars`, gerechnet mit Tempo und Taktart bei `tick`, sonst am Songanfang. Liegt die Länge fast genau auf ganzen Takten, gelten
 * die. Sonst stammt der Loop wohl aus einem anderen Tempo: Dann gilt die nächste Zahl aus 1, 2, 4, 8 …, sofern die Wiedergabe
 * ihn darauf anpassen kann, sonst die nächste ganze Zahl.
 */
export function suggestBars(song: Song, seconds: number, tick = 0): number {
  const { num, den } = (tick > 0 ? barAt(song.signature_map, tick).signature : song.signature_map[0]) ?? { num: 4, den: 4 }
  const clock = tempoClock(song.tempo_map)
  const exact = seconds / (clock.toSeconds(tick + (num * PPQ * 4) / den) - clock.toSeconds(tick))
  if (!Number.isFinite(exact) || exact <= 0) return 1
  const near = clamp(Math.round(exact), 1, LOOP_BARS_MAX)
  if (Math.abs(exact / near - 1) <= EXACT) return near
  const power = clamp(2 ** Math.round(Math.log2(exact)), 1, LOOP_BARS_MAX)
  return Math.abs(exact / power - 1) <= LOOP_STRETCH ? power : near
}
