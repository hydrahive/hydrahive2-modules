// Was die Zeilen für Spuren und Gruppen gemeinsam haben.
import type { Place } from "./Menu"

export const MAX_NAME = 120
export const DROP = { before: "inset 0 3px 0 #69d7ff", after: "inset 0 -3px 0 #69d7ff" }
/** Unter dem Knopf */
export const below = (el: Element): Place => {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 2 }
}

export const toggle = "h-6 w-6 shrink-0 rounded-[4px] border text-xs font-black"
export const off = "border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] text-[#9aa7bc] hover:text-[#e8eef8]"
