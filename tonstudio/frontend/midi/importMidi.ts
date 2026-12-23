// MIDI-Datei in ein Projekt importieren. Erst lesen und prüfen, dann das Original ablegen, zuletzt den Song anlegen:
// Scheitert ein Schritt, gibt es keinen halben Song.
import { tonstudioApi } from "../api"
import type { Song } from "../types"
import { MidiImportError } from "./errors"
import { MAX_MIDI_MB, readMidi } from "./read"
import type { ImportReport } from "./report"
import { midiToSong } from "./toSong"

export type ImportStep = "read" | "upload" | "create"

export async function importMidi(
  projectId: string, file: File, onStep: (step: ImportStep) => void = () => undefined,
): Promise<{ song: Song; report: ImportReport }> {
  onStep("read")
  if (file.size > MAX_MIDI_MB * 1024 * 1024) throw new MidiImportError("too_big", { limit: MAX_MIDI_MB })
  const { song, report } = midiToSong(await readMidi(await file.arrayBuffer(), file.name))
  onStep("upload")
  const original = await tonstudioApi.uploadScore(projectId, file)
  onStep("create")
  const created = await tonstudioApi.importSong(projectId, { ...song, score: { ...song.score, ref: original.source_rel } })
  return { song: created, report }
}
