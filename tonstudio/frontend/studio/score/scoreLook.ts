// Wie das Notenblatt aussieht. Das merkt sich der Browser, im Song steht davon nichts.
import { create } from "zustand"
import { SMOOTH_GRIDS, type SmoothGrid } from "../../score/smooth"
import type { Tonality } from "../../score/spelling"
import { recall, remember } from "../memory"

export const ZOOMS = [50, 65, 80, 100, 125, 150] as const
export const GRIDS = Object.keys(SMOOTH_GRIDS) as SmoothGrid[]

export interface ScoreLook {
  /** Alle MIDI-Spuren statt der gewählten */
  whole: boolean
  /** `null`: nicht glätten */
  grid: SmoothGrid | null
  /** Prozent */
  zoom: number
}

/** Gemerkt als „all 1/16 80“. Was nicht passt, fällt auf den Anfangswert zurück. */
export function parseLook(text: string): ScoreLook {
  const [whole, grid, zoom] = text.split(" ")
  return { whole: whole === "all", grid: GRIDS.find((g) => g === grid) ?? null, zoom: ZOOMS.find((z) => `${z}` === zoom) ?? 80 }
}
export const lookText = ({ whole, grid, zoom }: ScoreLook): string => `${whole ? "all" : "track"} ${grid ?? "off"} ${zoom}`

export const useScoreLook = create<ScoreLook>()(() => parseLook(recall("score")))
export function setLook(change: Partial<ScoreLook>): void {
  useScoreLook.setState(change)
  remember("score", lookText(useScoreLook.getState()))
}

/** „-3“ ist Es-Dur, „-3m“ c-Moll, alles andere: aus den Noten raten. */
export function parseTonality(text: string): Tonality | null {
  const found = /^(-?[0-7])(m?)$/.exec(text)
  return found ? { fifths: Number(found[1]), minor: found[2] === "m" } : null
}
export const tonalityText = ({ fifths, minor }: Tonality): string => `${fifths}${minor ? "m" : ""}`
