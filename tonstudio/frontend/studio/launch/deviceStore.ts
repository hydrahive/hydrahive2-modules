// Was das Launchpad gerade zeigt. Gehört nicht zum Song und nicht in den Verlauf.
import { create } from "zustand"
import type { SendName } from "../../edit/effectModel"
import type { Scale } from "../../edit/scales"
import type { Song } from "../../types"
import { useHarmony } from "../piano/harmony/harmonyStore"
import { songScale } from "../piano/songScale"
import { useStudio } from "../store"
import { START, type NoteLayout } from "./deviceModel"

export const VIEWS = ["session", "mixer", "note"] as const
export type View = (typeof VIEWS)[number]
/** Knöpfe rechts im Mixer, von oben. „Send A“ ist der Hall, „Send B“ das Echo. */
export const MIX_FUNCTIONS = ["volume", "pan", "send_a", "send_b", "stop", "mute", "solo", "arm"] as const
export type MixFunction = (typeof MIX_FUNCTIONS)[number]
export const MIX_SENDS: Partial<Record<MixFunction, SendName>> = { send_a: "reverb", send_b: "echo" }

interface DeviceState {
  view: View
  /** `null`: Der Mixer zeigt die Clips. */
  mix: MixFunction | null
  /** Erste gezeigte Spur */
  from: number
  layout: Exclude<NoteLayout, "drums">
  /** Tiefster Ton je Feld */
  first: Record<NoteLayout, number>
  /** Scharfe Spur: Ihre leeren Pads nehmen auf, statt sie zu stoppen. */
  arm: string | null
}
export const useDevice = create<DeviceState>()(() => ({ view: "session", mix: "volume", from: 0, layout: "scale", first: { ...START }, arm: null }))
// Spuren heißen in jedem Song „t1“, „t2“ …
useStudio.subscribe(({ song }, { song: before }) => { if (song?.id !== before?.id) useDevice.setState({ arm: null, from: 0 }) })

/** Leiter der Töne: selbst gewählt, sonst die Tonart des Songs, sonst c-Moll wie beim Launchpad */
export const playScale = (song: Song): Scale => useHarmony.getState().own ?? songScale(song) ?? { root: 0, kind: "minor" }
