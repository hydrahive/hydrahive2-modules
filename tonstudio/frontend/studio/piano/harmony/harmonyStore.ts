// Tonleiter-Hilfe, Akkord-Werkzeug und Hintergrund-Spuren: was eingestellt ist und was daraus für eine Spur folgt.
import { create } from "zustand"
import type { ChordOptions, ChordShape } from "../../../edit/chordTool"
import type { Scale } from "../../../edit/scales"
import type { MidiTrack, Song } from "../../../types"
import { recall, remember } from "../../memory"
import { useStudio } from "../../store"
import { songScale } from "../songScale"

/** `shade`: Töne außerhalb sind dunkel. `snap`: Zeichnen und Ziehen treffen zusätzlich nur Leitertöne. */
export const SCALE_MODES = ["off", "shade", "snap"] as const
export type ScaleMode = (typeof SCALE_MODES)[number]
/** In dieser Reihenfolge stehen sie zur Wahl. */
export const CHORD_SHAPES: readonly ChordShape[] = ["scale", "scale7", "", "m", "7", "maj7", "m7", "6", "9", "sus2", "sus4", "dim", "aug"]

interface HarmonyState {
  mode: ScaleMode
  /** `null`: die Tonart des Songs */
  own: Scale | null
  shape: ChordShape
  inversion: number
  /** Spuren im Hintergrund: `off`, `all` oder die ID einer Spur */
  ghosts: string
}

export const useHarmony = create<HarmonyState>()(() => ({
  mode: SCALE_MODES.find((m) => m === recall("piano-scale")) ?? "off", own: null, shape: "scale", inversion: 0,
  ghosts: recall("piano-ghosts") === "all" ? "all" : "off",
}))

export function pickMode(mode: ScaleMode): void {
  remember("piano-scale", mode)
  useHarmony.setState({ mode })
}
export function pickGhosts(ghosts: string): void {
  remember("piano-ghosts", ghosts === "all" ? "all" : "off")
  useHarmony.setState({ ghosts })
}

// Eine selbst gewählte Leiter und eine einzelne Spur gehören zu diesem Song. Im nächsten rasteten Noten sonst falsch ein.
useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id === before?.id) return
  const { own, ghosts } = useHarmony.getState()
  if (own || (ghosts !== "all" && ghosts !== "off")) useHarmony.setState({ own: null, ghosts: ghosts === "all" ? "all" : "off" })
})

/** Was für die geöffnete Spur gilt. Tonhöhen sind die der Noten, nicht die klingenden. */
export interface Harmony {
  /** Diese Leiter ist zu sehen. */
  shown: Scale | null
  /** Auf diese rasten Tonhöhen ein. */
  snap: Scale | null
  chord: ChordOptions
}
export const NO_HARMONY: Harmony = { shown: null, snap: null, chord: { shape: "scale" } }

/**
 * Leiter der Spur, `null`: keine. Die Tonart meint, was klingt: Bei einer transponierten Spur liegt sie auf anderen
 * Tasten. Ein Schlagzeug hat keine.
 */
export function trackScale(song: Song | null, track: MidiTrack, own: Scale | null): Scale | null {
  const scale = track.instrument.drums ? null : own ?? songScale(song)
  return scale && { ...scale, root: (((scale.root - track.transpose) % 12) + 12) % 12 }
}

export function harmonyOf({ mode, own, shape, inversion }: Omit<HarmonyState, "ghosts">, song: Song | null, track: MidiTrack): Harmony {
  const scale = trackScale(song, track, own)
  return { shown: mode === "off" ? null : scale, snap: mode === "snap" ? scale : null, chord: { shape, inversion, scale } }
}
