import type { MidiTrack, Song } from "../../types"
import { chosenTrack } from "../trackChoice"

/**
 * Die Spur, die spielt und aufnimmt: die gewählte, sonst die erste. Solange eine Aufnahme läuft, bleibt es ihre Spur,
 * sonst ginge nach einem Klick auf eine andere alles Gespielte an der Aufnahme vorbei.
 */
export function inputTrack(song: Song, recording: string | null, chosen: string | null): MidiTrack | null {
  const track = song.tracks.find((t) => t.id === recording) ?? chosenTrack(song, chosen)
  return track?.kind === "midi" ? track : null
}
