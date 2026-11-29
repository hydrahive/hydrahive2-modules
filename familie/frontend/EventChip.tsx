import { Lock, Repeat, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { timeOf } from "./dates"
import type { FamilyEvent } from "./types"

interface Props {
  event: FamilyEvent
  color: string
  onOpen: (e: FamilyEvent) => void
  /** Uhrzeit vor dem Titel zeigen (Monat/Liste), im Zeitraster steht sie schon am Rand. */
  showTime?: boolean
  /** Monatsraster: Titel darf auf zwei Zeilen umbrechen statt nach wenigen Buchstaben abzubrechen (Sichtprüfung 29.11.). */
  wrap?: boolean
  className?: string
}

/** Farbiger Termin-Chip: Farbbalken links, getönte Fläche, Uhrzeit, Titel, Symbole für Serie/Sichtbarkeit. */
export function EventChip({ event, color, onOpen, showTime = true, wrap = false, className = "" }: Props) {
  const { t } = useTranslation("familie")
  const time = showTime ? timeOf(event) : ""
  return (
    <button
      type="button"
      onClick={(ev) => { ev.stopPropagation(); onOpen(event) }}
      title={event.title}
      className={`group flex w-full min-w-0 ${wrap ? "items-start" : "items-center"} gap-1 overflow-hidden rounded-[3px] border-l-[3px] px-1.5 py-0.5 text-left text-[11px] leading-tight text-[#e8eef8] transition-[filter] hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/60 ${className}`}
      style={{ borderLeftColor: color, backgroundColor: `color-mix(in srgb, ${color} 22%, #0e1420)` }}
    >
      {time && <span className="shrink-0 font-bold tabular-nums text-[#c5d2e6]">{time}</span>}
      <span className={`min-w-0 flex-1 font-semibold ${wrap ? "line-clamp-2 break-words" : "truncate"}`}>{event.title}</span>
      {event.recurring && <Repeat size={10} className="shrink-0 text-[#9aa7bc]" aria-label={t("recurring")} />}
      {event.visibility === "private" && <Lock size={10} className="shrink-0 text-[#9aa7bc]" aria-label={t("privateEvent")} />}
      {event.visibility === "participants" && <Users size={10} className="shrink-0 text-[#9aa7bc]" aria-label={t("participantsEvent")} />}
    </button>
  )
}
