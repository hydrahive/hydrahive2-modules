// Klänge der eingefrorenen Spuren. Im Song steht nur, dass eine Spur eingefroren ist: Hier wird gerechnet, was fehlt oder
// nicht mehr passt, eine Spur nach der anderen. Bis ein Klang da ist, spielt der Synthesizer die Spur.
import { create } from "zustand"
import { freezeTrack, frozenInputs, isCurrent, renderBytes, sameInputs, type FrozenSound } from "../engine/freeze"
import type { MidiTrack, Song } from "../types"
import { samplesFor } from "./samples"
import { bankLoader, sampleRate, setFrozen, usePlayer } from "./player"
import { useStudio } from "./store"

/** Für alle eingefrorenen Spuren zusammen. Gemessen: 4,5 Minuten ohne Pausen brauchen 48 MB, in Stereo 95 MB. */
export const MAX_FROZEN_BYTES = 512_000_000
/** Tempo tippen oder Ziehen ändert den Song mehrmals hintereinander */
const SETTLE_MS = 400

/** `waiting`: noch nicht gerechnet, `memory`: passt nicht in die Grenze, `failed`: Rechnen ging schief */
export type FreezeState = "ready" | "working" | "waiting" | "memory" | "failed"

interface FrozenState {
  sounds: FrozenSound[]
  /** Spur, die gerade gerechnet wird, und wie weit es ist (0..1) */
  working: { songId: string; id: string; share: number } | null
  /** Warum eine Spur beim Synthesizer bleibt. Gilt, bis sie sich ändert. */
  problems: Record<string, { inputs: readonly unknown[]; why: "memory" | "failed" }>
}

export const useFrozen = create<FrozenState>()(() => ({ sounds: [], working: null, problems: {} }))
const set = useFrozen.setState
let timer: ReturnType<typeof setTimeout> | undefined

const frozenTracks = (song: Song | null) => song?.tracks.filter((t): t is MidiTrack => t.kind === "midi" && t.frozen === true) ?? []
const problemOf = ({ problems }: FrozenState, song: Song, track: MidiTrack) => {
  const known = problems[track.id]
  return known && sameInputs(known.inputs, frozenInputs(song, track)) ? known.why : undefined
}

export function freezeState(state: FrozenState, song: Song, track: MidiTrack): FreezeState {
  if (state.sounds.some((s) => s.trackId === track.id && isCurrent(s, song))) return "ready"
  return problemOf(state, song, track) ?? (state.working?.songId === song.id && state.working.id === track.id ? "working" : "waiting")
}

/** Nächste Spur ohne passenden Klang */
async function work(): Promise<void> {
  const { song, projectId } = useStudio.getState()
  if (!song || useFrozen.getState().working) return
  const track = frozenTracks(song).find((t) => freezeState(useFrozen.getState(), song, t) === "waiting")
  // Ohne Klick auf der Seite gibt der Browser keine Ausgabe her. Dann geht es mit dem ersten Play los.
  const rate = track && sampleRate()
  if (!track || !rate) return
  const used = useFrozen.getState().sounds.reduce((n, s) => n + s.bytes, 0)
  const problem = (why: "memory" | "failed") =>
    set({ problems: { ...useFrozen.getState().problems, [track.id]: { inputs: frozenInputs(song, track), why } } })
  set({ working: { songId: song.id, id: track.id, share: 0 } })
  try {
    const samples = samplesFor(projectId, rate)
    await samples.load({ ...song, tracks: [track] })
    if (renderBytes(song, track, rate, samples) > MAX_FROZEN_BYTES) problem("memory")
    else {
      const sound = await freezeTrack(song, track, rate, bankLoader(projectId), (share) => set({ working: { songId: song.id, id: track.id, share } }), samples)
      const now = useStudio.getState().song
      if (now?.id !== song.id || !isCurrent(sound, now)) { /* inzwischen geändert: verwerfen, `work` rechnet neu */ }
      else if (used + sound.bytes > MAX_FROZEN_BYTES) problem("memory")
      else set({ sounds: [...useFrozen.getState().sounds.filter((s) => s.trackId !== track.id), sound] })
    }
  } catch {
    problem("failed")
  }
  set({ working: null })
  void work()
}

function later(ms: number): void {
  clearTimeout(timer)
  timer = setTimeout(() => void work(), ms)
}

/** Verwirft, was nicht mehr passt, und rechnet nach. */
function follow(song: Song | null, before: Song | null): void {
  const { sounds, problems } = useFrozen.getState()
  const kept = song ? sounds.filter((s) => isCurrent(s, song)) : []
  if (kept.length < sounds.length) set({ sounds: kept })
  const other = song?.id !== before?.id
  // Wird Platz frei, darf es eine abgewiesene Spur noch einmal versuchen
  if (other || (kept.length < sounds.length && Object.keys(problems).length > 0)) set({ problems: {} })
  if (frozenTracks(song).length > 0) later(other ? 0 : SETTLE_MS)
}

/** Nach einem Fehler (zum Beispiel ohne Verbindung) noch einmal */
export function retryFrozen(): void {
  const rate = sampleRate()
  if (rate) samplesFor(useStudio.getState().projectId, rate).retry()
  set({ problems: {} })
  later(0)
}

useFrozen.subscribe((now, before) => {
  if (now.sounds !== before.sounds) setFrozen(now.sounds)
})
useStudio.subscribe((now, before) => {
  if (now.song !== before.song) follow(now.song, before.song)
})
if (useStudio.getState().song) follow(useStudio.getState().song, null)
// Nach dem Neuladen gibt es die Ausgabe erst mit dem ersten Play
usePlayer.subscribe((now, before) => {
  if (now.ready && !before.ready) later(0)
})
