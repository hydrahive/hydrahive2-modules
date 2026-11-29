import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { addDays, eventColor, eventsOnDay, iso } from "./dates"
import { agendaDay } from "./format"
import { EventChip } from "./EventChip"
import type { CalendarInfo, FamilyEvent } from "./types"

interface Props {
  from: Date
  to: Date               // exklusiv
  events: FamilyEvent[]
  calendars: CalendarInfo[]
  onOpen: (e: FamilyEvent) => void
  onNewOn: (day: string) => void
  /** Heute in der Zeitzone der Familie (Standard: Browser). */
  today?: Date
}

const timeRange = (e: FamilyEvent, allDay: string) =>
  e.all_day ? allDay : `${e.start_local!.slice(11, 16)} – ${e.end_local!.slice(11, 16)}`

/** Liste nach Tagen gruppiert. Leere Tage entfallen, außer heute – dort steht „Heute ist nichts geplant“. */
export function AgendaView({ from, to, events, calendars, onOpen, onNewOn, today }: Props) {
  const { t, i18n } = useTranslation("familie")
  const todayKey = iso(today ?? new Date())
  const groups = useMemo(() => {
    const out: { key: string; items: FamilyEvent[] }[] = []
    for (let d = from; d < to; d = addDays(d, 1)) {
      const key = iso(d)
      const items = eventsOnDay(events, key)
      if (items.length > 0 || key === todayKey) out.push({ key, items })
    }
    return out
  }, [from, to, events, todayKey])

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-s-box p-3">
      <ol className="mx-auto max-w-3xl space-y-4">
        {groups.map(({ key, items }) => {
          const today = key === todayKey
          return (
            <li key={key}>
              <div className="mb-1.5 flex items-center gap-2">
                <h3 className={`text-sm font-black capitalize ${today ? "text-[#69d7ff]" : "text-[#e8eef8]"}`}>{agendaDay(key, i18n.language)}</h3>
                {today && <span className="rounded-[3px] bg-[#163248] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#c8f2ff]">{t("today")}</span>}
                <span className="h-px flex-1 bg-s-rand" />
                <button type="button" onClick={() => onNewOn(key)} className="rounded-[4px] px-2 py-1 text-[11px] font-bold text-[#9aa7bc] hover:bg-s-hebung hover:text-[#e8eef8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45">
                  + {t("newEvent")}
                </button>
              </div>
              {items.length === 0 ? (
                <p className="rounded-[4px] border border-dashed border-s-rand px-3 py-2 text-xs text-[#9aa7bc]">{t("nothingToday")}</p>
              ) : (
                <ul className="space-y-1">
                  {items.map((e) => (
                    <li key={`${e.id}-${e.occurrence_key ?? ""}`} className="flex items-stretch gap-2">
                      <span className="w-24 shrink-0 pt-1 text-right text-xs font-bold tabular-nums text-[#9aa7bc]">{timeRange(e, t("allDay"))}</span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <EventChip event={e} color={eventColor(e, calendars)} onOpen={onOpen} showTime={false} className="py-1.5 text-xs" />
                        {(e.location || e.persons.length > 0) && (
                          <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-1 text-[11px] text-[#9aa7bc]">
                            {e.location && <span>{e.location}</span>}
                            {e.persons.map((p) => (
                              <span key={p.id} className="inline-flex items-center gap-1">
                                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />{p.name}
                              </span>
                            ))}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
