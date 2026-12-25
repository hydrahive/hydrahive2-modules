// Vorschläge von Agenten als reine Funktionen für `useStudio.change`. Ein Vorschlag wird ein neuer Block mit eigenem Pattern
// auf seiner Spur oder auf einer neuen. Alles, was schon im Song steht, behält seine Objekte. Geht es nicht, wirft die
// Funktion einen `EditError`, und der Song bleibt, wie er war.
import type { GridRow, MidiTrack, Note, Part, Pattern, Song } from "../types"
import { EditError } from "./errors"
import { MAX_TICK, withinLimits } from "./limits"
import { freshPartIds, freshPatternIds, isMidi } from "./parts"
import { addTrack } from "./tracks"

export type ProposalKind = "beat" | "bass" | "melody" | "accompaniment"
export type ProposalState = "open" | "accepted" | "discarded"

/** Genau eins von beiden ist gesetzt. `transpose` und `velocity_offset`: So stand die Spur beim Ablegen. */
export interface ProposalTarget {
  track_id: string | null
  new_track: { name: string; program: number; drums: boolean } | null
  transpose: number
  velocity_offset: number
}

/** Was alle Arten gemeinsam haben (backend/proposal_model.py). Alle Texte stammen vom Agenten. */
export interface ProposalBase {
  id: string
  state: ProposalState
  title: string
  reason: string
  song_version: number
  origin: { agent_id: string; agent: string; session_id: string; user: string; created_at: string }
  updated_at: string
}

/** Vorschlag mit Noten, wie in der Liste des Servers, also ohne die Noten selbst. Der Ablauf steht in arrangement.ts. */
export interface ProposalSummary extends ProposalBase {
  kind: ProposalKind
  target: ProposalTarget
  tick_start: number
  length: number
  /** Zahl der Noten im Pattern */
  notes: number
  pattern_length: number
}
export type Proposal = Omit<ProposalSummary, "notes" | "pattern_length"> & { pattern: Pattern }

/** Spur, auf die der Vorschlag kommt. `null`: Er bringt eine neue mit. */
function targetTrack(song: Song, { track_id }: ProposalTarget): MidiTrack | null {
  if (track_id === null) return null
  const track = song.tracks.find((t) => t.id === track_id)
  if (!track) throw new EditError("proposal_track", 0)
  if (!isMidi(track)) throw new EditError("proposal_audio", 0)
  if (track.frozen) throw new EditError("proposal_frozen", 0)
  return track
}

/** Was dem Übernehmen schon ohne Blick auf die Noten im Weg steht */
export function targetProblem(song: Song, target: ProposalTarget): EditError | null {
  try {
    targetTrack(song, target)
    return null
  } catch (error) {
    if (error instanceof EditError) return error
    throw error
  }
}

const within = (pitch: number) => pitch >= 0 && pitch <= 127

/**
 * Das Pattern so, dass es auf der Spur klingt wie beim Ablegen gemeint. Eigene Samples richten sich nach der geschriebenen
 * Tonhöhe, ihre Noten bleiben also stehen. Der Anschlag kommt so nah heran, wie 1 bis 127 es zulassen.
 */
export function fittedPattern(pattern: Pattern, target: ProposalTarget, track: Pick<MidiTrack, "transpose" | "velocity_offset" | "pads">): Pattern {
  const shift = target.transpose - track.transpose
  const louder = target.velocity_offset - track.velocity_offset
  const sampled = (pitch: number) => track.pads?.[pitch] !== undefined
  const moved = (pitch: number) => (sampled(pitch) ? pitch : pitch + shift)
  const place = (pitch: number): number => {
    const to = moved(pitch)
    // Ein verschobener Ton darf nicht auf einem fremden Sample landen, dort klänge etwas ganz anderes.
    if (!within(to) || (!sampled(pitch) && (!within(to + track.transpose) || sampled(to)))) throw new EditError("proposal_pitch", 0)
    return to
  }
  const loud = (velocity: number) => {
    const meant = Math.min(127, Math.max(1, velocity + target.velocity_offset))
    return Math.min(127, Math.max(1, meant - track.velocity_offset))
  }
  const notes = pattern.notes.map((note): Note => {
    const pitch = place(note[2])
    const velocity = louder === 0 ? note[3] : loud(note[3])
    if (pitch === note[2] && velocity === note[3]) return note
    const next = [...note] as Note
    next[2] = pitch
    next[3] = velocity
    return next
  })
  if (notes.every((note, i) => note === pattern.notes[i])) return pattern
  const { rows } = pattern.grid
  if (!rows || shift === 0) return { ...pattern, notes }
  const shifted: Record<string, GridRow> = Object.fromEntries(
    Object.entries(rows).map(([pitch, row]) => [moved(Number(pitch)), row] as const).filter(([pitch]) => within(pitch)))
  return { ...pattern, notes, grid: { ...pattern.grid, rows: shifted } }
}

/** Was ein Vorschlag im Song ergibt. `trackId` ist bei einer neuen Spur ihre neue ID. */
export interface PlacedProposal {
  song: Song
  trackId: string
  part: Part
  pattern: Pattern
}

/** Der Song mit dem Vorschlag, dazu, was davon neu ist. Damit lässt er sich auch anhören oder einzeichnen, ohne ihn zu übernehmen. */
export function placeProposal(song: Song, proposal: Proposal): PlacedProposal {
  const { target, tick_start, length } = proposal
  if (tick_start + length > MAX_TICK) throw new EditError("ticks", MAX_TICK)
  const found = targetTrack(song, target)
  const base = found ? song : withNewTrack(song, proposal)
  const track = found ?? (base.tracks.find((t) => !song.tracks.includes(t)) as MidiTrack)
  const pattern = fittedPattern(proposal.pattern, target, track)
  const part: Part = { id: freshPartIds(song)(), pattern_id: freshPatternIds(song)(), tick_start, length, offset: 0, mute: false }
  const next = withinLimits({
    ...base,
    patterns: { ...base.patterns, [part.pattern_id]: pattern },
    tracks: base.tracks.map((t) => (t === track ? { ...track, parts: [...track.parts, part] } : t)),
  })
  return { song: next, trackId: track.id, part, pattern }
}

function withNewTrack(song: Song, { kind, target }: Proposal): Song {
  const { name, program, drums } = target.new_track ?? { name: "", program: 0, drums: false }
  const next = addTrack(song, { kind: drums ? "drums" : "midi", name })
  const tracks = next.tracks.map((t) => {
    if (song.tracks.includes(t) || !isMidi(t)) return t
    return { ...t, role: kind === "bass" && !drums ? "bass" as const : t.role, instrument: { ...t.instrument, program } }
  })
  return { ...next, tracks }
}

/** Der Song mit dem Vorschlag als neuem Block, für `change` */
export const withProposal = (song: Song, proposal: Proposal): Song => placeProposal(song, proposal).song

/**
 * Nur zum Anhören: der Vorschlag im Song, auch wenn seine Spur gerade stumm ist oder andere Spuren Solo haben.
 * `alone`: Sonst klingt nichts, auch nicht die übrigen Blöcke der Spur.
 */
export function heardProposal(song: Song, proposal: Proposal, alone: boolean): Song {
  const { song: placed, trackId, part } = placeProposal(song, proposal)
  const own = placed.tracks.find((t) => t.id === trackId) as MidiTrack
  const { group: groupId, ...free } = own
  const group = placed.groups?.find((g) => g.id === groupId)
  if (alone) {
    const tracks = placed.tracks.map((t) => {
      if (t === own) return { ...(group?.mute ? free : own), mute: false, solo: true, parts: [part] }
      return t.kind === "midi" ? { ...t, mute: true, solo: false, parts: [] } : { ...t, mute: true, solo: false, clips: [] }
    })
    return { ...placed, tracks, ...(placed.groups && { groups: placed.groups.map((g) => (g.solo ? { ...g, solo: false } : g)) }) }
  }
  const solos = placed.tracks.some((t) => t.solo) || (placed.groups?.some((g) => g.solo) ?? false)
  if (!own.mute && !group?.mute && (!solos || own.solo || group?.solo)) return placed
  // Eine stumme Gruppe bleibt es: Ihre anderen Spuren sollen nicht mit aufwachen.
  const awake: MidiTrack = { ...(group?.mute ? free : own), mute: false, solo: solos }
  return { ...placed, tracks: placed.tracks.map((t) => (t === own ? awake : t)) }
}
