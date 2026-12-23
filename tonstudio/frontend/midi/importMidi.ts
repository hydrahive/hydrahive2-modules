// MIDI-Datei in ein Projekt importieren. Erst lesen und prüfen, dann das Original ablegen, zuletzt den Song anlegen:
// Scheitert ein Schritt, gibt es keinen halben Song.
import { tonstudioApi } from "../api"
import type { Song } from "../types"
import { MidiImportError } from "./errors"
import { MAX_MIDI_MB, readMidi } from "./read"
import type { ImportReport } from "./report"
import { midiToSong } from "./toSong"

export async function importMidi(projectId: string, file: File): Promise<{ song: Song; report: ImportReport }> {
  if (file.size > MAX_MIDI_MB * 1024 * 1024) throw new MidiImportError("too_big", { limit: MAX_MIDI_MB })
  const { song, report } = midiToSong(await readMidi(await file.arrayBuffer(), file.name))
  const original = await tonstudioApi.uploadScore(projectId, file)
  const created = await tonstudioApi.importSong(projectId, { ...song, score: { ...song.score, ref: original.source_rel } })
  return { song: created, report }
}
