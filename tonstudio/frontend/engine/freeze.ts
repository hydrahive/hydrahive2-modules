// Einfrieren: rechnet eine MIDI-Spur mit `renderOffline` zu fertigem Klang, ohne Lautstärke, Panorama, Stumm und Solo,
// denn der Klang läuft beim Abspielen noch durch den Kanalzug. Der Versatz der Spur steckt im Klang.
import { flattenSong } from "../core/flatten"
import type { MidiTrack, Song } from "../types"
import type { Fade } from "./fades"
import { renderOffline } from "./offline"
import { padSeconds } from "./padPlayer"
import type { SampleStore } from "./samples"
import type { LoadBank } from "./types"

/** So lange darf der letzte Ton ausklingen */
const TAIL_S = 10
/** Leiser als -100 dB gilt als Stille */
const SILENCE = 1e-5
/** Stille ab dieser Länge kostet keinen Speicher */
const GAP_S = 1
/** Etwas Stille bleibt um jedes Stück stehen */
const PAD_S = 0.02
const BYTES = 4

export interface FrozenPiece {
  /** Sekunden ab Songanfang */
  at: number
  /** Ein Kanal, wenn links und rechts gleich sind */
  buffer: AudioBuffer
  /** Ausschnitt und Lautstärke eines Audio-Clips, sonst gilt der ganze Klang */
  offset?: number
  /** Dauer in der Wiedergabe, auch wenn `rate` nicht 1 ist */
  length?: number
  gain?: number
  /** Abspielgeschwindigkeit eines Loops, sonst 1 */
  rate?: number
  /** Setzt mitten im Ton ein und blendet deshalb kurz ein */
  soft?: boolean
  /** Ein- und Ausblenden eines Audio-Clips */
  fade?: Fade
}
export const pieceSeconds = (p: FrozenPiece): number => p.length ?? p.buffer.duration

export interface FrozenSound {
  trackId: string
  /** Woraus der Klang gerechnet ist, siehe `frozenInputs` */
  inputs: readonly unknown[]
  /** Versatz der Spur in Sekunden */
  delay: number
  pieces: FrozenPiece[]
  bytes: number
}

/** Alles, wovon der Klang abhängt. Der Song ist unveränderlich, darum genügt bei Blöcken, Patterns und Samples dasselbe Objekt. */
export function frozenInputs(song: Song, track: MidiTrack): unknown[] {
  const { soundfont, bank, program, drums } = track.instrument
  return [
    soundfont, bank, program, drums, track.transpose, track.velocity_offset, track.delay_ms, track.pads, track.parts,
    ...track.parts.map((p) => song.patterns[p.pattern_id]), ...song.tempo_map.flatMap((p) => [p.tick, p.bpm, !!p.ramp]),
  ]
}

export const sameInputs = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i])

/** Passt der Klang noch zu seiner Spur? */
export function isCurrent(sound: FrozenSound, song: Song): boolean {
  const track = song.tracks.find((t) => t.id === sound.trackId)
  return track?.kind === "midi" && track.frozen === true && sameInputs(sound.inputs, frozenInputs(song, track))
}

/** Die Spur allein. Gruppe, Summe, Effekte, Seitenkette, Limiter, Automation, Hall und Echo dürfen nicht in den Klang, sie wirken beim Abspielen. */
const soloSong = (song: Song, track: MidiTrack): Song =>
  ({ ...song, groups: undefined, master: { ...song.master, gain_db: 0, limiter: undefined, automation: undefined }, tracks: [{ ...track, gain_db: 0, pan: 0, mute: false, solo: false, effects: undefined, sends: {}, sidechain: undefined, automation: [] }] })

/** Sekunden bis zum Ende des Ausklangs, 0 für eine Spur ohne Noten */
function renderSeconds(alone: Song, samples?: SampleStore): number {
  const [{ events }] = flattenSong(alone)
  const { pads } = alone.tracks[0] as MidiTrack
  let end = 0
  for (const e of events) {
    if (e.type === "on") end = Math.max(end, events[events.length - 1].time + TAIL_S)
    if (e.type !== "hit") continue
    // Ein langes Sample klingt weit über die letzte Note hinaus.
    const pad = pads?.[e.pitch]
    const buffer = pad && samples?.get(pad.source_rel)
    end = Math.max(end, events[events.length - 1].time + TAIL_S, buffer ? e.time + padSeconds(pad, buffer.duration) : 0)
  }
  return end
}

/** So viel Speicher braucht das Rechnen, bevor die Stille wegfällt. Eigene Samples sollten schon geladen sein. */
export const renderBytes = (song: Song, track: MidiTrack, sampleRate: number, samples?: SampleStore): number =>
  Math.ceil(renderSeconds(soloSong(song, track), samples) * sampleRate) * 2 * BYTES

/** Fehlt ein eigenes Sample, scheitert es: Sonst bliebe der Ersatzklang eingefroren, auch wenn die Datei wieder da ist. */
export async function freezeTrack(
  song: Song, track: MidiTrack, sampleRate: number, loadBank: LoadBank, progress?: (share: number) => void, samples?: SampleStore,
): Promise<FrozenSound> {
  const alone = soloSong(song, track)
  const error = await samples?.load(alone)
  if (error) throw error
  const to = renderSeconds(alone, samples)
  const pieces = to > 0 ? cut(await renderOffline(alone, { from: 0, to, sampleRate }, loadBank, progress, samples)) : []
  const bytes = pieces.reduce((n, { buffer }) => n + buffer.length * buffer.numberOfChannels * BYTES, 0)
  return { trackId: track.id, inputs: frozenInputs(song, track), delay: track.delay_ms / 1000, pieces, bytes }
}

/** Behält nur die Stellen, an denen etwas klingt, als [Anfang, Ende) in Werten. */
export function loudRanges(left: Float32Array, right: Float32Array, gap: number, pad: number): [number, number][] {
  const out: [number, number][] = []
  let last = -Infinity
  for (let i = 0; i < left.length; i++) {
    if (Math.abs(left[i]) < SILENCE && Math.abs(right[i]) < SILENCE) continue
    if (i - last > gap) out.push([Math.max(0, i - pad), 0])
    last = i
    out[out.length - 1][1] = Math.min(left.length, i + pad)
  }
  return out
}

function cut(sound: AudioBuffer): FrozenPiece[] {
  const { sampleRate } = sound
  const [left, right] = [sound.getChannelData(0), sound.getChannelData(1)]
  return loudRanges(left, right, GAP_S * sampleRate, Math.round(PAD_S * sampleRate)).map(([from, to]) => {
    const sides = [left.subarray(from, to), right.subarray(from, to)]
    const mono = sides[0].every((v, i) => v === sides[1][i])
    const buffer = new AudioBuffer({ length: to - from, sampleRate, numberOfChannels: mono ? 1 : 2 })
    for (let side = 0; side < buffer.numberOfChannels; side++) buffer.copyToChannel(sides[side], side)
    return { at: from / sampleRate, buffer }
  })
}
