import { useMemo } from "react"
import { CalendarCheck } from "lucide-react"
import { useTranslation } from "react-i18next"
import { addDays, eventColor, eventsOnDay, iso } from "./dates"
import { dayShort } from "./format"
import type { CalendarInfo, FamilyEvent } from "./types"

interface Props {
  /** Heute in der Zeitzone der Familie. */
  today: Date
  events: FamilyEvent[]
  calendars: CalendarInfo[]
  onOpen: (e: FamilyEvent) => void
  /** „+ N weitere“: den Tag in der Tagesansicht öffnen (`JJJJ-MM-TT`). */
  onOpenDay: (day: string) => void
}

const MAX_PER_DAY = 4

const timeText = (e: FamilyEvent, allDay: string) => (e.all_day ? allDay : e.start_local!.slice(11, 16))

/** Kachel „Heute“: die Termine von heute und morgen, je Termin ein Farbpunkt der ersten Person. Klick öffnet den Termin. */
export function TodayTile({ today, events, calendars, onOpen, onOpenDay }: Props) {
  const { t, i18n } = useTranslation("familie")
  const days = useMemo(() => [0, 1].map((n) => {
    const date = addDays(today, n)
    const key = iso(date)
    return { n, date, key, items: eventsOnDay(events, key) }
  }), [today, events])

  return (
    <section aria-label={t("tile.title")} className="shrink-0 border-b border-s-rand bg-s-innen px-3 py-2.5">
      <div className="mb-2 flex items-center gap-2">
        <CalendarCheck size={14} className="text-[#69d7ff]" />
        <h2 className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa7bc]">{t("tile.title")}</h2>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {days.map(({ n, date, key, items }) => (
          <div key={n} className="min-w-0">
            <h3 className={`mb-1 text-xs font-black ${n === 0 ? "text-[#69d7ff]" : "text-[#e8eef8]"}`}>
              {n === 0 ? t("tile.today") : t("tile.tomorrow")}
              <span className="ml-2 font-semibold capitalize text-[#9aa7bc]">{dayShort(date, i18n.language)}</span>
            </h3>
            {items.length === 0 ? (
              <p className="text-xs text-[#9aa7bc]">{n === 0 ? t("tile.nothingToday") : t("tile.nothingTomorrow")}</p>
            ) : (
              <ul className="space-y-0.5">
                {items.slice(0, MAX_PER_DAY).map((e) => (
                  <li key={`${e.id}-${e.occurrence_key ?? ""}`}>
                    <button type="button" onClick={() => onOpen(e)} title={e.title}
                      className="flex w-full min-w-0 items-center gap-2 rounded-[4px] px-1.5 py-1 text-left text-xs hover:bg-s-hebung focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45">
                      <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: eventColor(e, calendars) }} />
                      <span className="w-12 shrink-0 font-bold tabular-nums text-[#c5d2e6]">{timeText(e, t("tile.allDayShort"))}</span>
                      <span className="min-w-0 flex-1 truncate font-semibold text-[#e8eef8]">{e.title}</span>
                      {e.persons.length > 0 && <span className="hidden shrink-0 truncate text-[11px] text-[#9aa7bc] sm:inline sm:max-w-24">{e.persons.map((p) => p.name).join(", ")}</span>}
                    </button>
                  </li>
                ))}
                {items.length > MAX_PER_DAY && (
                  <li>
                    <button type="button" onClick={() => onOpenDay(key)} title={t("openDay")}
                      className="rounded-[4px] px-1.5 py-0.5 text-[11px] font-bold text-[#69d7ff] hover:bg-s-hebung hover:text-[#8fe3ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45">
                      {t("moreEvents", { n: items.length - MAX_PER_DAY })}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
