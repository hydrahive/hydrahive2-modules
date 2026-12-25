// Mitgelieferte Regeln. Ihre Namen stehen in texts.ts unter `logical_preset_…`.
import { PPQ } from "../core/time"
import type { Action, Condition, Group, RuleBody, RuleField } from "./logicalRule"

const SIXTEENTH = PPQ / 4
const note: Condition = { test: "kind", kind: "note" }
const range = (field: RuleField, min: number | null, max: number | null, negate = false): Condition => ({ test: "range", field, min, max, ...(negate && { negate }) })
const all = (...conditions: Condition[]): Group => ({ match: "all", conditions })
const any = (...conditions: Condition[]): Group => ({ match: "any", conditions })
/** Geschlossen, getreten, offen */
const hats = any(range("pitch", 42, 42), range("pitch", 44, 44), range("pitch", 46, 46))
const rule = (groups: Group[], ...actions: Action[]): Omit<RuleBody, "name"> => ({ match: "all", groups, actions })

export const PRESET_IDS = ["ghosts", "quiet_hats", "accent", "humanize", "short", "legato", "octave", "crescendo", "top", "thin", "half_hats", "grid", "echo"] as const
export type PresetId = (typeof PRESET_IDS)[number]

export const LOGICAL_PRESETS: Record<PresetId, Omit<RuleBody, "name">> = {
  ghosts: rule([all(note, range("value", null, 25))], { do: "delete" }),
  quiet_hats: rule([hats, all(range("value", null, 39))], { do: "delete" }),
  accent: rule([all(note), any({ test: "beat", beat: 1, tolerance: 30 }, { test: "beat", beat: 3, tolerance: 30 })], { do: "add", field: "value", value: 20 }),
  humanize: rule([all(note)], { do: "random", field: "value", min: -8, max: 8, relative: true, seed: 1 }, { do: "random", field: "tick", min: -5, max: 5, relative: true, seed: 2 }),
  // Kürzer als ein Vierundsechzigstel
  short: rule([all(note, range("length", null, PPQ / 16 - 1))], { do: "delete" }),
  legato: rule([all(note)], { do: "legato" }),
  octave: rule([all(note)], { do: "copy", ticks: 0, pitch: 12 }),
  crescendo: rule([all(note)], { do: "ramp", field: "value", start: 40, end: 110 }),
  // Einzelne Töne sind dort die Oberstimme.
  top: rule([all(note), any({ test: "chord", role: "top" }, { test: "chord", role: "any", negate: true })], { do: "select" }),
  // Pedale, Bankwahl und (N)RPN wirken nur vollständig, und der letzte Wert muss stehen bleiben.
  thin: rule([all({ test: "kind", kind: "cc" }, range("controller", 64, 69, true), range("controller", 96, 127, true), range("controller", 0, 0, true), range("controller", 6, 6, true),
    range("controller", 32, 32, true), range("controller", 38, 38, true), { test: "edge", edge: "last", negate: true }, { test: "every", n: 2, offset: 2 })], { do: "delete" }),
  // „Jede zweite“ zählt unter den Hi-Hats, deshalb stehen sie als Ausschluss in derselben Gruppe.
  half_hats: rule([all(note, range("pitch", 42, 46), range("pitch", 43, 43, true), range("pitch", 45, 45, true), { test: "every", n: 2, offset: 2 })], { do: "set", field: "p", value: 0.5 }),
  grid: rule([all(note)], { do: "quantize", step: SIXTEENTH }),
  echo: rule([all(note)], { do: "copy", ticks: PPQ / 2, pitch: 0 }, { do: "multiply", field: "value", value: 0.6 }),
}
