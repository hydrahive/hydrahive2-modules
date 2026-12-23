// Noten anderer Spuren für den Hintergrund der Pianorolle: was zur selben Zeit klingt wie der geöffnete Block. Läuft er
// in Schleife, gilt für jede Stelle das erste Mal, dass sie erklingt. Reine Funktionen, gezeigt wird nur, geändert nichts.
import { isStatePart } from "../../../edit/seamState"
import type { MidiTrack, Note, Song, Track } from "../../../types"
import { trackColor } from "../../facts"
import { notesBetween, PITCHES, type Roll } from "../roll"

export interface GhostLayer {
  color: string
  /** Ticks ab Pattern-Anfang des geöffneten Blocks, Tonhöhen in seiner Transposition */
  notes: Note[]
}

/** Mehr zeigt der Hintergrund nicht: Ein winziges Pattern in Schleife hielte sonst die Seite an. */
export const MAX_GHOSTS = 20_000

/** Schlagzeug-Noten sind keine Tonhöhen, deshalb steht Schlagzeug nur hinter Schlagzeug. */
export const canGhost = (track: Track, own: MidiTrack): track is MidiTrack =>
  track.kind === "midi" && track.id !== own.id && track.instrument.drums === own.instrument.drums

/** Ein Stück der Pianorolle (`from` bis `to`) und die Songstelle, an der sein Pattern-Anfang läge */
interface Stretch {
  from: number
  to: number
  at: number
}

/** Beginnt der Block mitten im Pattern, erklingt der Teil davor erst im zweiten Durchlauf, wenn der Block so weit reicht. */
function stretches({ part, pattern, end }: Roll): Stretch[] {
  const offset = part.offset % pattern.length
  const at = part.tick_start - offset
  const second = Math.min(offset, offset + part.length - pattern.length)
  if (second <= 0) return [{ from: 0, to: end, at }]
  return [{ from: 0, to: second, at: at + pattern.length }, { from: offset, to: end, at }]
}

/** `pick`: `off`, `all` oder die ID einer Spur */
export function ghostLayers(song: Song, roll: Roll, pick: string): GhostLayer[] {
  // Ein Pattern ohne Block klingt zu keiner Stelle des Songs.
  if (pick === "off" || roll.loose) return []
  const out: GhostLayer[] = []
  const pieces = stretches(roll)
  let room = MAX_GHOSTS
  song.tracks.forEach((track, index) => {
    if (!canGhost(track, roll.track) || (pick !== "all" && pick !== track.id)) return
    const notes: Note[] = []
    const shift = track.transpose - roll.track.transpose
    for (const part of track.parts) {
      const pattern = song.patterns[part.pattern_id]
      if (!pattern?.notes.length || pattern.length < 1 || part.mute || isStatePart(song.patterns, part)) continue
      const offset = part.offset % pattern.length
      for (const { from, to, at } of pieces) {
        const first = part.tick_start - offset - at
        const end = part.tick_start + part.length - at
        for (let round = Math.max(0, Math.floor((from - first) / pattern.length)); room > 0; round++) {
          const base = first + round * pattern.length
          if (base >= Math.min(end, to)) break
          for (const [tick, length, pitch, velocity] of notesBetween(pattern, from - base, to - base)) {
            const own = pitch + shift
            if ((round === 0 && tick < offset) || base + tick >= end || tick >= pattern.length || own < 0 || own >= PITCHES || room <= 0) continue
            room--
            const start = Math.max(from, base + tick)
            notes.push([start, Math.min(base + tick + length, end, to) - start, own, velocity])
          }
        }
      }
    }
    if (notes.length > 0) out.push({ color: trackColor(track, index), notes })
  })
  return out
}
