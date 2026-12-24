// Ein Knopf und eine Taste für beide Arten der Aufnahme: Die gewählte Spur entscheidet, ob Noten oder das Mikrofon gemeint sind.
import type { Track } from "../../types"
import { startMicRecording, stopMicRecording } from "./micRecorder"
import { startRecording, stopRecording } from "./recorder"
import { useRecorder } from "./recorderState"

export const startOn = (track: Track): Promise<void> => (track.kind === "audio" ? startMicRecording(track.id) : startRecording(track.id))

export function stopAny(): void {
  if (useRecorder.getState().source === "mic") stopMicRecording()
  else stopRecording()
}
