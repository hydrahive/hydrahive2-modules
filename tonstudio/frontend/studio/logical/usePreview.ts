import { useEffect, useMemo, useRef, useState } from "react"
import type { SongEvent } from "../../edit/eventFields"
import type { RuleBody } from "../../edit/logicalRule"
import { useEventChoice } from "../list/listStore"
import { useNoteSelection } from "../piano/noteSelection"
import type { Roll } from "../piano/roll"
import { useStudio } from "../store"
import { clearMarks, runTargets, sharedBlocks, targetsOf, useRuleMarks, type Outcome, type Scope } from "./logicalStore"

/** Dauert das Rechnen länger, wartet die Vorschau eine Pause beim Ändern ab. */
export const SLOW_MS = 100
const PAUSE_MS = 300
const NONE: ReadonlySet<SongEvent> = new Set()

/** Was die Regel täte. Hebt die Treffer im gezeigten Block hervor. `waiting`: Das Ergebnis gehört noch zum vorigen Stand. */
export function usePreview(roll: Roll, rule: RuleBody, scope: Scope): { outcome: Outcome[]; shared: number; waiting: boolean } {
  const song = useStudio((s) => s.song), id = roll.part.pattern_id, selecting = scope === "selection"
  const notes = useNoteSelection((s) => (selecting && s.patternId === id ? s.chosen : NONE))
  const events = useEventChoice((s) => (selecting && s.patternId === id ? s.chosen : NONE))
  const { match, groups, actions } = rule
  // Ohne den Namen: Beim Tippen dort ändert sich an der Vorschau nichts.
  const now = useMemo(() => ({ song, roll, scope, notes, events, rule: { name: "", match, groups, actions } }), [song, roll, scope, notes, events, match, groups, actions])
  const [late, setLate] = useState(now)
  const cost = useRef(0)
  const slow = cost.current > SLOW_MS, asked = slow ? late : now
  useEffect(() => {
    if (!slow) return
    const timer = setTimeout(() => setLate(now), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [now, slow])
  const found = useMemo(() => {
    const from = performance.now()
    const targets = asked.song ? targetsOf(asked.song, asked.roll, asked.scope, new Set<SongEvent>([...asked.events, ...asked.notes])) : []
    const outcome = runTargets(targets, asked.rule)
    cost.current = performance.now() - from
    return { outcome, shared: asked.song ? sharedBlocks(asked.song, asked.roll, asked.scope, targets) : 0 }
  }, [asked])
  useEffect(() => {
    const own = found.outcome.find((x) => x.id === id)
    useRuleMarks.setState({ patternId: id, marks: new Set(own?.result.hits) })
  }, [found, id])
  useEffect(() => clearMarks, [])
  return { ...found, waiting: asked !== now }
}
