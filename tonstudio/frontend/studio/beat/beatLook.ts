// Maße und Farben, die Raster und Zeilen gemeinsam haben
import type { Mark } from "./beatModel"

/** Name und Schalter der Zeile */
export const NAME_PX = 204
export const ROW_PX = 27
export const LINES: Record<Mark["kind"], string> = { bar: "border-[#9aa7bc]", beat: "border-[rgb(var(--hh-s-rand-hover,70_97_127))]", "": "border-transparent" }
export const focus = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
