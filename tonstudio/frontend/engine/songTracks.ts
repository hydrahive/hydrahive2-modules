import type { MidiTrack, Song } from "../types"
import { audibleIds } from "./strip"
import type { EngineTrack } from "./types"

/** MIDI-Spuren eines Songs für den Motor. Solo gilt über alle Spuren, auch eine Audiospur auf Solo schaltet MIDI stumm. */
export function songTracks(song: Song): EngineTrack[] {
  const audible = audibleIds(song.tracks, song.groups)
  return song.tracks.filter((t): t is MidiTrack => t.kind === "midi").map((t) => ({
    id: t.id,
    soundfont: t.instrument.soundfont,
    program: t.instrument.program,
    bank: t.instrument.bank,
    drums: t.instrument.drums,
    gainDb: t.gain_db,
    pan: t.pan,
    mute: !audible.has(t.id),
    solo: false,
    ...(t.group !== undefined && { group: t.group }),
    ...(t.effects && { effects: t.effects }),
    sends: t.sends,
  }))
}
