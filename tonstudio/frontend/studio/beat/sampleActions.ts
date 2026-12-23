// Befehle für das eigene Sample einer Zeile. Gerechnet wird in edit/pads.ts, ein Zug am Regler ist ein Schritt.
import { changePad, clearPad, newPad, padOf, setPad } from "../../edit/pads"
import { editSong } from "../blockActions"
import { trimmed, type Edge } from "./sampleModel"

/**
 * Legt eine Datei auf die Zeile. Lautstärke, Panorama und Gruppe bleiben beim Tauschen, sie gehören zum Platz im Kit.
 * Ausschnitt und Tonhöhe gehören zur alten Datei und beginnen neu.
 */
export const putSample = (trackId: string, pitch: number, source_rel: string): void => editSong("sample_set", (s) => {
  const track = s.tracks.find((t) => t.id === trackId)
  const old = track && padOf(track, pitch)
  if (old?.source_rel === source_rel) return s
  return setPad(s, trackId, pitch, { ...newPad(source_rel), ...(old && { gain_db: old.gain_db, pan: old.pan, choke: old.choke }) })
})
export const dropSample = (trackId: string, pitch: number): void => editSong("sample_clear", (s) => clearPad(s, trackId, pitch))

export const setTune = (trackId: string, pitch: number, tune: number, merge = true): void =>
  editSong("sample_tune", (s) => changePad(s, trackId, pitch, { tune }), merge ? `sample-tune-${trackId}-${pitch}` : undefined)
export const setPadGain = (trackId: string, pitch: number, gain_db: number): void =>
  editSong("sample_gain", (s) => changePad(s, trackId, pitch, { gain_db }), `sample-gain-${trackId}-${pitch}`)
export const setPadPan = (trackId: string, pitch: number, pan: number): void =>
  editSong("sample_pan", (s) => changePad(s, trackId, pitch, { pan }), `sample-pan-${trackId}-${pitch}`)
export const setChoke = (trackId: string, pitch: number, choke: number): void => editSong("sample_choke", (s) => changePad(s, trackId, pitch, { choke }))
/** Zieht Anfang oder Ende. `duration`: Länge der Datei, `null` unbekannt */
export const trimPad = (trackId: string, pitch: number, edge: Edge, seconds: number, duration: number | null): void => editSong("sample_trim", (s) => {
  const track = s.tracks.find((t) => t.id === trackId)
  const pad = track && padOf(track, pitch)
  return pad ? changePad(s, trackId, pitch, trimmed(pad, duration, edge, seconds)) : s
}, `sample-${edge}-${trackId}-${pitch}`)
export const wholeFile = (trackId: string, pitch: number): void => editSong("sample_trim", (s) => changePad(s, trackId, pitch, { start_s: 0, end_s: null }))
