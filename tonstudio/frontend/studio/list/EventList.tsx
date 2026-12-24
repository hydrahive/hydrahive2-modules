import { useMemo } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import type { SongEvent } from "../../edit/eventFields"
import { filterEvents } from "../../edit/eventFilter"
import { orderedEvents } from "../../edit/eventList"
import { NAMED_LANES } from "../piano/lanes/laneModel"
import { useNoteSelection } from "../piano/noteSelection"
import type { Roll } from "../piano/roll"
import { useRoll } from "../piano/useRoll"
import { BUILTIN } from "../soundStore"
import { EventGrid } from "./EventGrid"
import { useEventChoice, useEventList } from "./listStore"
import type { ListLook } from "./listText"
import { ListTools } from "./ListTools"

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
  const { t, i18n } = useTranslation("tonstudio")
  const id = roll.part.pattern_id, { drums, soundfont } = roll.track.instrument, { language } = i18n
  const filter = useEventList((s) => s.filter)
  const only = useEventList((s) => (s.only?.patternId === id ? s.only.events : null))
  const notes = useNoteSelection((s) => (s.patternId === id ? s.chosen : null))
  const events = useEventChoice((s) => (s.patternId === id ? s.chosen : null))
  const chosen = useMemo(() => new Set<SongEvent>([...(events ?? []), ...(notes ?? [])]), [events, notes])
  const all = orderedEvents(roll.pattern)
  const list = useMemo(() => filterEvents(all, filter, only), [all, filter, only])
  const look = useMemo((): ListLook => ({
    bars: roll.bars, drums, builtin: soundfont === BUILTIN, language, kind: (kind) => t(`list_kind_${kind}`),
    controller: (n) => ((NAMED_LANES as readonly string[]).includes(`cc${n}`) ? t(`lane_name_cc${n}`) : t("list_controller")),
  }), [roll.bars, drums, soundfont, language, t])
  return (
    <div data-event-list className="flex min-h-0 flex-1 flex-col">
      {tools && createPortal(<ListTools roll={roll} shown={list.length} all={all.length} chosen={chosen.size} look={look} />, tools)}
      <EventGrid roll={roll} list={list} chosen={chosen} look={look} />
    </div>
  )
}
