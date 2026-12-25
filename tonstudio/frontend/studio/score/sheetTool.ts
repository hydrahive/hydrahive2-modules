// Werkzeug des Notenblatts, der Notenwert des Stifts und was ein Vorleseprogramm zuletzt sagen soll. Nichts davon steht im Song.
import { create } from "zustand"
import { PPQ } from "../../core/time"
import { SMOOTH_GRIDS, type SmoothGrid } from "../../score/smooth"

export const BASES = [1, 2, 4, 8, 16, 32] as const
export interface NoteValue {
  /** 4: Viertel */
  base: (typeof BASES)[number]
  kind: "plain" | "dotted" | "triplet"
}
const FACTOR = { plain: 1, dotted: 3 / 2, triplet: 2 / 3 }
export const valueTicks = ({ base, kind }: NoteValue): number => ((PPQ * 4) / base) * FACTOR[kind]
export const valueName = ({ base, kind }: NoteValue): string => `1/${base}${kind === "dotted" ? "." : kind === "triplet" ? "T" : ""}`

/** Raster beim Verschieben: das des Glättens, sonst Sechzehntel */
export const gridStep = (grid: SmoothGrid | null): number => (grid ? SMOOTH_GRIDS[grid] : PPQ / 4)
/** Raster des Stifts: Triolen haben ihr eigenes, und kürzere Werte als 1/16 brauchen ein feineres. */
export const penStep = (grid: SmoothGrid | null, value: NoteValue): number =>
  value.kind === "triplet" ? valueTicks(value) : grid ? SMOOTH_GRIDS[grid] : Math.min(PPQ / 4, (PPQ * 4) / value.base)

export const useSheetTool = create<{ pen: boolean; value: NoteValue; said: string; pitches: Readonly<Record<string, number>> }>()(() => ({
  pen: false, value: { base: 4, kind: "plain" }, said: "", pitches: {},
}))
export const setPen = (pen: boolean): void => useSheetTool.setState({ pen })
export const setValue = (value: NoteValue): void => useSheetTool.setState({ value })
/** Zweimal derselbe Text wäre keine Änderung, und ein Vorleseprogramm bliebe still. */
export const say = (text: string): void => useSheetTool.setState(({ said }) => ({ said: said === text ? `${text}\u00a0` : text }))
/** Zuletzt benutzte klingende Tonhöhe einer Spur, für das Setzen mit Enter */
export const usedPitch = (trackId: string, pitch: number): void => useSheetTool.setState(({ pitches }) => ({ pitches: { ...pitches, [trackId]: pitch } }))
