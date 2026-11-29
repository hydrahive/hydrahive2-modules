import { useRef } from "react"
import { Download, Eye, EyeOff, Rss, Settings2, Upload } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AdminAction } from "@/features/cockpit/admin/ui"
import { isSubscription } from "./abo"
import { PersonChips } from "./PersonChips"
import type { CalendarInfo, Person } from "./types"

interface Props {
  calendars: CalendarInfo[]
  persons: Person[]
  hidden: number[]
  personIds: number[]
  isAdmin: boolean
  onToggleCalendar: (id: number) => void
  onPersons: (ids: number[]) => void
  onSetup: () => void
  /** Kalender als .ics laden; `null` = alle. Fehlt die Funktion, gibt es keine Knöpfe. */
  onExport?: (calendar: CalendarInfo | null) => void
  /** Eine .ics-Datei in einen lokalen Kalender einlesen. */
  onImport?: (calendar: CalendarInfo, file: File) => void
  /** Export/Import läuft gerade. */
  transferBusy?: boolean
}

/** Kalender ein-/ausblenden und nach Personen filtern. */
export function Sidebar({ calendars, persons, hidden, personIds, isAdmin, onToggleCalendar, onPersons, onSetup, onExport, onImport, transferBusy = false }: Props) {
  const { t } = useTranslation("familie")
  const fileInput = useRef<HTMLInputElement>(null)
  const importInto = useRef<CalendarInfo | null>(null)
  const iconButton = "grid h-7 w-7 shrink-0 place-items-center rounded-[4px] text-[#9aa7bc] hover:bg-s-hebung hover:text-[#e8eef8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 disabled:opacity-40"
  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-3">
      <section>
        <h3 className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa7bc]">{t("side.calendars")}</h3>
        {calendars.length === 0 ? <p className="text-xs text-[#9aa7bc]">{t("side.noCalendars")}</p> : (
          <ul className="space-y-1">
            {calendars.map((c) => {
              const off = hidden.includes(c.id)
              return (
                <li key={c.id} className="flex items-center gap-0.5">
                  <button
                    type="button" aria-pressed={!off} onClick={() => onToggleCalendar(c.id)} title={off ? t("side.show") : t("side.hide")}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-[4px] px-2 py-1.5 text-left text-sm hover:bg-s-hebung focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45"
                  >
                    <span className="h-3 w-3 shrink-0 rounded-[3px] border-2" style={{ borderColor: c.color, backgroundColor: off ? "transparent" : c.color }} />
                    <span className={`min-w-0 flex-1 truncate font-semibold ${off ? "text-[#6f7d94] line-through" : "text-[#e8eef8]"}`}>{c.name}</span>
                    {isSubscription(c) && <><Rss size={12} className="shrink-0 text-[#9aa7bc]" aria-hidden /><span className="sr-only">{t("abo.symbolLabel")}</span></>}
                    {off ? <EyeOff size={14} className="shrink-0 text-[#6f7d94]" /> : <Eye size={14} className="shrink-0 text-[#9aa7bc]" />}
                  </button>
                  {onExport && !isSubscription(c) && (
                    <button type="button" disabled={transferBusy} onClick={() => onExport(c)} className={iconButton}
                      aria-label={t("transfer.exportOne", { name: c.name })} title={t("transfer.exportOne", { name: c.name })}><Download size={13} /></button>
                  )}
                  {onImport && !isSubscription(c) && (
                    <button type="button" disabled={transferBusy} onClick={() => { importInto.current = c; fileInput.current?.click() }} className={iconButton}
                      aria-label={t("transfer.importInto", { name: c.name })} title={t("transfer.importInto", { name: c.name })}><Upload size={13} /></button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {onExport && calendars.length > 0 && (
          <button type="button" disabled={transferBusy} onClick={() => onExport(null)}
            className="mt-2 flex w-full items-center gap-2 rounded-[4px] px-2 py-1.5 text-left text-xs font-bold text-[#69d7ff] hover:bg-s-hebung hover:text-[#8fe3ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 disabled:opacity-40">
            <Download size={13} />{t("transfer.exportAll")}
          </button>
        )}
        {onImport && (
          <input ref={fileInput} type="file" accept=".ics,text/calendar" className="hidden" tabIndex={-1} aria-hidden data-testid="ics-input"
            onChange={(e) => {
              const file = e.target.files?.[0]
              const target = importInto.current
              e.target.value = ""                       // dieselbe Datei darf noch einmal gewählt werden
              if (file && target) onImport(target, file)
            }} />
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa7bc]">{t("side.people")}</h3>
          {personIds.length > 0 && (
            <button type="button" onClick={() => onPersons([])} className="text-[11px] font-bold text-[#69d7ff] hover:text-[#8fe3ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45">
              {t("side.showAll")}
            </button>
          )}
        </div>
        <PersonChips persons={persons} selected={personIds} onChange={onPersons} />
        <p className="mt-2 text-[11px] leading-relaxed text-[#9aa7bc]">{t("side.filterHint")}</p>
      </section>

      {isAdmin && (
        <AdminAction onClick={onSetup} className="mt-auto justify-start"><Settings2 size={14} />{t("side.setup")}</AdminAction>
      )}
    </div>
  )
}
