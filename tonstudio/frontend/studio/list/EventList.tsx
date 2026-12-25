import { useMemo } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import type { SongEvent } from "../../edit/eventFields"
import { filterEvents } from "../../edit/eventFilter"
import { orderedEvents } from "../../edit/eventList"
import { useRuleMarks } from "../logical/logicalStore"
import { useNoteSelection } from "../piano/noteSelection"
import type { Roll } from "../piano/roll"
import { useRoll } from "../piano/useRoll"
import { EventGrid } from "./EventGrid"
import { useEventChoice, useEventList } from "./listStore"
import { ListTools } from "./ListTools"
import { useListLook } from "./useListLook"

/** Reiter „Liste“: jedes Ereignis des Blocks als Zeile. `tools`: Platz für Filter und Knöpfe */
export function EventList({ tools }: { tools: HTMLElement | null }) {
  const { t } = useTranslation("tonstudio")
  const found = useRoll()
  if (found) return <List key={found.roll.part.pattern_id} roll={found.roll} tools={tools} />
  return (
    <div className="grid min-h-0 flex-1 place-items-center p-4 text-center">
      <div>
        <p className="text-sm font-black text-[#e8eef8]">{t("piano_empty")}</p>
        <p className="mt-1 text-sm text-[#9aa7bc]">{t("list_empty_text")}</p>
      </div>
    </div>
  )
}

function List({ roll, tools }: { roll: Roll; tools: HTMLElement | null }) {
  const id = roll.part.pattern_id
  const filter = useEventList((s) => s.filter)
  const only = useEventList((s) => (s.only?.patternId === id ? s.only.events : null))
  const notes = useNoteSelection((s) => (s.patternId === id ? s.chosen : null))
  const events = useEventChoice((s) => (s.patternId === id ? s.chosen : null))
  const chosen = useMemo(() => new Set<SongEvent>([...(events ?? []), ...(notes ?? [])]), [events, notes])
  const all = orderedEvents(roll.pattern)
  const list = useMemo(() => filterEvents(all, filter, only), [all, filter, only])
  const look = useListLook(roll)
  const marks = useRuleMarks((s) => (s.patternId === id ? s.marks : null))
  return (
    <div data-event-list className="flex min-h-0 flex-1 flex-col">
      {tools && createPortal(<ListTools roll={roll} shown={list.length} all={all.length} chosen={chosen.size} look={look} />, tools)}
      <EventGrid roll={roll} list={list} chosen={chosen} marks={marks} look={look} />
    </div>
  )
}
