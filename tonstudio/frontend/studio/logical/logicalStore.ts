// Fenster „Logical“: die Regel, an der gerade gebaut wird, worauf sie wirkt, und das Anwenden als ein Schritt im Verlauf.
import { create } from "zustand"
import type { SongEvent } from "../../edit/eventFields"
import { withPattern, type EventChoice } from "../../edit/eventList"
import type { RulePlace } from "../../edit/logicalMatch"
import type { RuleBody } from "../../edit/logicalRule"
import { runRule, type RuleResult } from "../../edit/logicalRun"
import { isStatePart } from "../../edit/seamState"
import type { Pattern, Song } from "../../types"
import { editSong } from "../blockActions"
import { RULE_STEP } from "../history"
import { chooseEvents, chosenEvents, settleChoice } from "../list/listStore"
import { useLower } from "../lowerStore"
import { barsFrom, type Roll } from "../piano/roll"
import { openWindow, useToolWindow } from "../piano/toolWindows"
import { useStudio } from "../store"
import { barStretches, type BarStretch } from "../timeline/grid"

export const SCOPES = ["selection", "block", "track"] as const
export type Scope = (typeof SCOPES)[number]

export const NEW_RULE: RuleBody = { name: "", match: "all", groups: [{ match: "all", conditions: [{ test: "kind", kind: "note" }] }], actions: [{ do: "select" }] }
interface LogicalState {
  scope: Scope
  /** Woher die Regel stammt: ID einer mitgelieferten oder eigenen, leer: neu */
  source: string
  draft: RuleBody
}
export const useLogical = create<LogicalState>()(() => ({ scope: "block", source: "", draft: NEW_RULE }))
export const editDraft = (change: Partial<RuleBody>): void => useLogical.setState(({ draft }) => ({ draft: { ...draft, ...change } }))

const NONE: EventChoice = new Set()
/** Treffer der Vorschau im gezeigten Pattern. Liste und Pianorolle heben sie hervor. */
export const useRuleMarks = create<{ patternId: string; marks: EventChoice }>()(() => ({ patternId: "", marks: NONE }))
export const clearMarks = (): void => useRuleMarks.setState({ patternId: "", marks: NONE })

export interface Target {
  id: string
  pattern: Pattern
  place: RulePlace & { bars: readonly BarStretch[] }
}
/** Worauf die Regel wirkt. Geister-Kopien zählen einmal, ihre Takte kommen vom ersten Block. */
export function targetsOf(song: Song, roll: Roll, scope: Scope, chosen: EventChoice): Target[] {
  if (scope !== "track") return [{ id: roll.part.pattern_id, pattern: roll.pattern, place: { bars: roll.bars, only: scope === "selection" ? chosen : null } }]
  const stretches = barStretches(song.signature_map), seen = new Set<string>(), out: Target[] = []
  for (const part of roll.track.parts) {
    const id = part.pattern_id
    if (seen.has(id) || isStatePart(song.patterns, part)) continue
    seen.add(id)
    out.push({ id, pattern: song.patterns[id], place: { bars: id === roll.part.pattern_id ? roll.bars : barsFrom(stretches, part.tick_start - part.offset), only: null } })
  }
  return out
}

/** So viele Blöcke außerhalb der Geltung ändern sich mit, weil sie dieselben Noten benutzen. */
export function sharedBlocks(song: Song, roll: Roll, scope: Scope, targets: readonly Target[]): number {
  if (scope !== "track") return roll.others
  const ids = new Set(targets.map((x) => x.id))
  return song.tracks.reduce((n, t) => n + (t.kind === "midi" && t.id !== roll.track.id ? t.parts.filter((p) => ids.has(p.pattern_id)).length : 0), 0)
}

export type Outcome = Target & { result: RuleResult }
export const runTargets = (targets: readonly Target[], rule: RuleBody): Outcome[] => targets.map((x) => ({ ...x, result: runRule(x.pattern, rule, x.place) }))

/** Wendet die Regel an. Danach sind die Treffer des gezeigten Blocks gewählt. Ändert sie nichts, entsteht auch kein Schritt. */
export function applyRule(roll: Roll, rule: RuleBody, name: string): void {
  const { song } = useStudio.getState(), id = roll.part.pattern_id
  if (!song) return
  const was = chosenEvents(id), before = song.patterns[id]
  const outcome = runTargets(targetsOf(song, { ...roll, pattern: before }, useLogical.getState().scope, was), rule)
  const own = outcome.find((x) => x.id === id)?.result, wanted: Iterable<SongEvent> = own?.selected ?? []
  if (outcome.every((x) => x.result.pattern === x.pattern)) return chooseEvents(id, wanted)
  editSong(`${RULE_STEP}${name}`, (s) => outcome.reduce((now, x) => withPattern(now, x.id, x.result.pattern), s))
  if (useStudio.getState().song !== song) settleChoice(id, before, was, own?.changed ?? new Map(), wanted)
}

// Das Fenster gehört zu Liste und Pianorolle und bleibt beim Wechsel zwischen beiden offen.
useLower.subscribe(({ open, tab }) => {
  if ((!open || (tab !== "list" && tab !== "piano")) && useToolWindow.getState().open === "logical") openWindow(null)
})
