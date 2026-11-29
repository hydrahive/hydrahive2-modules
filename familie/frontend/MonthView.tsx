import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { eventColor, eventsOnDay, iso, monthGrid, parseDay, splitVisible } from "./dates"
import { agendaDay } from "./format"
import { pressKey } from "./keys"
import { EventChip } from "./EventChip"
import type { CalendarInfo, FamilyEvent } from "./types"

interface Props {
  anchor: Date
  events: FamilyEvent[]
  calendars: CalendarInfo[]
  onOpen: (e: FamilyEvent) => void
  onNewOn: (day: string) => void
  onOpenDay: (day: string) => void
  /** Heute in der Zeitzone der Familie (Standard: Browser). */
  today?: Date
}

/** Monatsraster Mo–So: heute hervorgehoben, höchstens 3 Chips je Tag, Klick auf freie Fläche legt einen Termin an. */
export function MonthView({ anchor, events, calendars, onOpen, onNewOn, onOpenDay, today }: Props) {
  const { t, i18n } = useTranslation("familie")
  const todayKey = today ? iso(today) : ""
  const rows = useMemo(() => monthGrid(anchor, todayKey ? parseDay(todayKey) : undefined), [anchor, todayKey])
  const weekdays = t("weekdays", { returnObjects: true }) as string[]
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-7 border-b border-s-rand bg-s-kopf">
        {weekdays.map((w, i) => (
          <div key={w} className={`px-2 py-1.5 text-center text-[10px] font-bold uppercase tracking-[0.12em] ${i > 4 ? "text-[#69d7ff]/80" : "text-[#9aa7bc]"}`}>{w}</div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1" style={{ gridTemplateRows: `repeat(${rows.length}, minmax(6.5rem, 1fr))` }}>
        {rows.map((row) => (
          <div key={row[0].key} className="grid grid-cols-7">
            {row.map((cell) => {
              const { shown, more } = splitVisible(eventsOnDay(events, cell.key))
              return (
                <div
                  key={cell.key} role="button" tabIndex={0}
                  onClick={() => onNewOn(cell.key)}
                  onKeyDown={pressKey(() => onNewOn(cell.key))} aria-label={t("newOnDay", { day: agendaDay(cell.key, i18n.language) })}
                  className={`flex min-w-0 cursor-pointer flex-col gap-0.5 border-b border-r border-s-rand p-1 text-left transition-colors hover:bg-s-hebung/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]/45 ${
                    cell.inMonth ? (cell.weekend ? "bg-s-innen/60" : "bg-s-box") : "bg-s-tief"}`}
                >
                  <button
                    type="button" onClick={(e) => { e.stopPropagation(); onOpenDay(cell.key) }} title={t("openDay")}
                    aria-label={`${t("openDay")}: ${agendaDay(cell.key, i18n.language)}`}
                    className={`mb-0.5 grid h-6 min-w-6 place-items-center self-start rounded-full px-1 text-xs font-bold tabular-nums hover:bg-s-hebung focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 ${
                      cell.today ? "bg-[#69d7ff] text-[#07121c] hover:bg-[#8fe3ff]" : cell.inMonth ? "text-[#e8eef8]" : "text-[#6f7d94]"}`}
                  >
                    {cell.date.getDate()}
                  </button>
                  {shown.map((e) => (
                    <EventChip key={`${e.id}-${e.occurrence_key ?? ""}`} event={e} color={eventColor(e, calendars)} onOpen={onOpen} wrap />
                  ))}
                  {more > 0 && (
                    <button
                      type="button" onClick={(ev) => { ev.stopPropagation(); onOpenDay(cell.key) }}
                      className="rounded-[3px] px-1.5 py-0.5 text-left text-[11px] font-bold text-[#69d7ff] hover:bg-s-hebung focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45"
                    >
                      {t("moreEvents", { n: more })}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
