import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { addDays, eventColor, eventsOnDay, familyNow, iso, sameDay, weekStart } from "./dates"
import { pressKey } from "./keys"
import { EventChip } from "./EventChip"
import { dayShort, hourLabel } from "./format"
import { nowMinutes, placeEvents } from "./layout"
import type { CalendarInfo, FamilyEvent } from "./types"

interface Props {
  mode: "week" | "day"
  anchor: Date
  events: FamilyEvent[]
  calendars: CalendarInfo[]
  onOpen: (e: FamilyEvent) => void
  /** Klick ins Raster: Tag und Uhrzeit (auf eine halbe Stunde gerundet); ganztägig = Klick in die Leiste oben. */
  onNewAt: (day: string, time: string | null) => void
  /** IANA-Zeitzone der Familie für „heute“ und die Jetzt-Linie. */
  timeZone?: string
}

const HOUR_PX = 48
const FIRST_VISIBLE_HOUR = 7

/** Zeitraster 0–24 Uhr mit ganztägiger Leiste oben, Jetzt-Linie und Scroll auf 7 Uhr. */
export function TimeGridView({ mode, anchor, events, calendars, onOpen, onNewAt, timeZone }: Props) {
  const { t, i18n } = useTranslation("familie")
  const scroller = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => familyNow(timeZone))
  const days = useMemo(() => {
    const first = mode === "week" ? weekStart(anchor) : anchor
    return Array.from({ length: mode === "week" ? 7 : 1 }, (_, i) => addDays(first, i))
  }, [mode, anchor])

  useEffect(() => { scroller.current && (scroller.current.scrollTop = FIRST_VISIBLE_HOUR * HOUR_PX) }, [mode])
  useEffect(() => {
    setNow(familyNow(timeZone))
    const id = window.setInterval(() => setNow(familyNow(timeZone)), 60_000)
    return () => window.clearInterval(id)
  }, [timeZone])

  const cols = `3.25rem repeat(${days.length}, minmax(0, 1fr))`
  const dayEvents = days.map((d) => eventsOnDay(events, iso(d)))
  const clickTime = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const minutes = Math.min(23 * 60 + 30, Math.max(0, Math.floor(((e.clientY - rect.top) / HOUR_PX) * 2) * 30))
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid border-b border-s-rand bg-s-kopf" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => {
          const today = sameDay(d, now)
          return (
            <div key={iso(d)} className="min-w-0 border-l border-s-rand px-1 py-1.5 text-center">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-bold ${today ? "bg-[#69d7ff] text-[#07121c]" : "text-[#e8eef8]"}`}>
                {dayShort(d, i18n.language)}
              </span>
            </div>
          )
        })}
      </div>

      <div className="grid border-b border-s-rand bg-s-box" style={{ gridTemplateColumns: cols }}>
        <div className="px-1 py-1.5 text-right text-[10px] font-bold uppercase leading-4 tracking-wider text-[#9aa7bc]">{t("allDay")}</div>
        {days.map((d, i) => (
          <div
            key={iso(d)} role="button" tabIndex={0} onClick={() => onNewAt(iso(d), null)}
            onKeyDown={pressKey(() => onNewAt(iso(d), null))} aria-label={`${t("allDay")}: ${t("newEvent")}`}
            className="flex min-h-9 min-w-0 cursor-pointer flex-col gap-0.5 border-l border-s-rand p-0.5 hover:bg-s-hebung/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]/45"
          >
            {dayEvents[i].filter((e) => e.all_day).map((e) => (
              <EventChip key={`${e.id}-${e.occurrence_key ?? ""}`} event={e} color={eventColor(e, calendars)} onOpen={onOpen} />
            ))}
          </div>
        ))}
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-s-box">
        <div className="relative grid" style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[10px] font-bold tabular-nums text-[#9aa7bc]" style={{ top: h * HOUR_PX, display: h === 0 ? "none" : undefined }}>
                {hourLabel(h)}
              </span>
            ))}
          </div>
          {days.map((d, i) => {
            const key = iso(d)
            const placed = placeEvents(dayEvents[i], key)
            const today = sameDay(d, now)
            return (
              <div
                key={key} onClick={(e) => onNewAt(key, clickTime(e))} tabIndex={0} aria-label={t("newEvent")}
                onKeyDown={pressKey(() => onNewAt(key, `${String(Math.min(23, Math.max(FIRST_VISIBLE_HOUR, now.getHours() + 1))).padStart(2, "0")}:00`))}
                className={`relative cursor-pointer border-l border-s-rand ${today ? "bg-[#69d7ff]/[0.04]" : ""}`}
                style={{ backgroundImage: "linear-gradient(to bottom, rgb(var(--hh-s-rand, 43 56 82) / 0.7) 1px, transparent 1px)", backgroundSize: `100% ${HOUR_PX}px` }}
              >
                {placed.map((p) => (
                  <div
                    key={`${p.event.id}-${p.event.occurrence_key ?? ""}`} className="absolute px-px"
                    style={{ top: (p.top / 60) * HOUR_PX, height: (p.height / 60) * HOUR_PX - 1, left: `${(p.col / p.cols) * 100}%`, width: `${100 / p.cols}%` }}
                  >
                    <EventChip
                      event={p.event} color={eventColor(p.event, calendars)} onOpen={onOpen}
                      className="h-full flex-col !items-start gap-0 !overflow-hidden py-1"
                    />
                  </div>
                ))}
                {today && (
                  <div className="pointer-events-none absolute left-0 right-0 z-10 flex items-center" style={{ top: (nowMinutes(now) / 60) * HOUR_PX }} aria-label={t("now")}>
                    <span className="-ml-1 h-2 w-2 rounded-full bg-rose-400" />
                    <span className="h-px flex-1 bg-rose-400" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
