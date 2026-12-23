// Noten anderer Spuren für den Hintergrund der Pianorolle: was zur selben Zeit klingt wie der geöffnete Block. Läuft er
// in Schleife, gilt sein erster Durchlauf. Reine Funktionen, gezeigt wird nur, geändert nichts.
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

/** `pick`: `off`, `all` oder die ID einer Spur */
export function ghostLayers(song: Song, roll: Roll, pick: string): GhostLayer[] {
  if (pick === "off") return []
  const out: GhostLayer[] = []
  let room = MAX_GHOSTS
  song.tracks.forEach((track, index) => {
    if (!canGhost(track, roll.track) || (pick !== "all" && pick !== track.id)) return
    const notes: Note[] = []
    const shift = track.transpose - roll.track.transpose
    for (const part of track.parts) {
      const pattern = song.patterns[part.pattern_id]
      if (!pattern?.notes.length || pattern.length < 1 || part.mute || isStatePart(song.patterns, part)) continue
      const offset = part.offset % pattern.length
      const first = part.tick_start - offset - roll.origin
      const end = part.tick_start + part.length - roll.origin
      for (let round = Math.max(0, Math.floor(-first / pattern.length)); room > 0; round++) {
        const base = first + round * pattern.length
        if (base >= Math.min(end, roll.end)) break
        const from = round === 0 ? offset : 0
        for (const [tick, length, pitch, velocity] of notesBetween(pattern, -base, roll.end - base)) {
          const own = pitch + shift
          if (tick < from || base + tick >= end || tick >= pattern.length || own < 0 || own >= PITCHES || room <= 0) continue
          room--
          notes.push([base + tick, Math.min(length, end - base - tick), own, velocity])
        }
      }
    }
    if (notes.length > 0) out.push({ color: trackColor(track, index), notes })
  })
  return out
}
