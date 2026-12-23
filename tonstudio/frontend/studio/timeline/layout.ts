// Maße, die Spurliste und Zeitachse teilen, damit ihre Zeilen auf gleicher Höhe liegen (CSS-Pixel).
import { STRIPS, type StripKind } from "../strips"

export const ROW_HEIGHT = 60
export const ROW_GAP = 4
export const ROW_PITCH = ROW_HEIGHT + ROW_GAP
export const RULER_HEIGHT = 24
export const SECTION_HEIGHT = 20
/** Kopf über den Zeilen: Taktlineal und Abschnitte */
export const HEAD_HEIGHT = RULER_HEIGHT + SECTION_HEIGHT
/** Rollleiste unter den Zeilen */
export const BAR_HEIGHT = 14

/** Leisten über dem Taktlineal, wenn sie ausgeklappt sind */
export const STRIP_HEIGHT: Record<StripKind, number> = { chords: 20, tempo: 34, signature: 18 }
export const stripTop = (kind: StripKind): number => STRIPS.slice(0, STRIPS.indexOf(kind)).reduce((y, k) => y + STRIP_HEIGHT[k], 0)
export const STRIPS_HEIGHT = STRIPS.reduce((y, k) => y + STRIP_HEIGHT[k], 0)
