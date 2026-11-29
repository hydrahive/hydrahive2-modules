import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { AdminAction } from "@/features/cockpit/admin/ui"
import { CockpitShell } from "@/features/cockpit/CockpitShell"
import { CockpitTopbar } from "@/features/cockpit/CockpitTopbar"
import { EmptyState } from "@/shared/EmptyState"
import { hasLocalCalendar, requestErrorText } from "./abo"
import { errorCode, errorMessage } from "./api"
import { AgendaView } from "./AgendaView"
import { CalendarToolbar } from "./CalendarToolbar"
import { familyNow, iso, parseDay, shift } from "./dates"
import { EventEditor, type EditorRequest } from "./EventEditor"
import { filterEvents, loadHidden, saveHidden } from "./filters"
import { MonthView } from "./MonthView"
import { SetupPanel } from "./SetupPanel"
import { Sidebar } from "./Sidebar"
import { TimeGridView } from "./TimeGridView"
import { TodayTile } from "./TodayTile"
import { downloadCalendar, exportFileName, importCalendarFile, importMessage } from "./transfer"
import type { CalendarInfo, ViewMode } from "./types"
import { useBase, useEvents, useTodayEvents, useTodayKey, useWidth } from "./useFamilie"
import leerBild from "./assets/leer.webp"

/** Hinweis für Nicht-Admins ohne Kalender bzw. ohne Verknüpfung (verknüpft ≠ „gehörst nicht zur Familie“, Review 40bf1c16). */
export function memberNoticeKeys(linked: boolean, t: (k: string) => string): { title: string; hint: string } {
  return linked ? { title: t("setupFirstTitle"), hint: t("noCalendarMemberHint") } : { title: t("notLinkedTitle"), hint: t("notLinkedHint") }
}

/** Familien-Kalender: Monat, Woche, Tag und Liste mit Seitenleiste, Termin-Dialog und Einrichtung für Admins. */
export function FamiliePage() {
  const { t } = useTranslation("familie")
  const base = useBase()
  const width = useWidth()
  const [mode, setMode] = useState<ViewMode>("month")
  const [anchor, setAnchor] = useState(() => new Date())
  const [hidden, setHidden] = useState<number[] | null>(null)
  const [personIds, setPersonIds] = useState<number[]>([])
  const [editor, setEditor] = useState<EditorRequest | null>(null)
  const [setup, setSetup] = useState(false)
  const [sideOpen, setSideOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [transferBusy, setTransferBusy] = useState(false)

  const isAdmin = base.me?.is_admin === true
  const linked = base.me?.linked === true
  const ev = useEvents(mode, anchor, width, linked && base.problem === "none")
  const narrow = ev.view !== mode || width < 640

  // Gemerkte Kalender-Auswahl erst laden, wenn die Kalender da sind.
  useEffect(() => { if (hidden === null && !base.loading && base.problem === "none") setHidden(loadHidden(base.calendars)) }, [base.loading, base.problem, base.calendars, hidden])

  const hiddenIds = hidden ?? []
  const shown = useMemo(() => filterEvents(ev.events, hiddenIds, personIds), [ev.events, hiddenIds, personIds])
  const toggleCalendar = (id: number) => {
    const next = hiddenIds.includes(id) ? hiddenIds.filter((x) => x !== id) : [...hiddenIds, id]
    setHidden(next); saveHidden(next)
  }

  const tz = base.me?.timezone
  const todayKey = useTodayKey(tz)                    // Minutentakt: nach Mitternacht gilt der neue Tag
  const today = useMemo(() => parseDay(todayKey), [todayKey])
  // Stand die Ansicht auf „heute“, wandert sie mit in den neuen Tag (Wand-Modus); sonst bleibt der gewählte Tag.
  const lastToday = useRef(todayKey)
  useEffect(() => {
    const before = lastToday.current
    lastToday.current = todayKey
    if (before !== todayKey) setAnchor((a) => (iso(a) === before ? parseDay(todayKey) : a))
  }, [todayKey])
  const [todayTick, setTodayTick] = useState(0)
  const todayEvents = useTodayEvents(todayKey, linked && base.problem === "none" && !base.loading && base.calendars.length > 0, todayTick)
  const reloadEvents = () => { ev.reload(); setTodayTick((n) => n + 1) }
  const reloadAll = () => { base.reload(); reloadEvents() }

  /** Export und Import: Meldung oben auf der Seite, Fehler mit verständlichem Text. */
  const transfer = async (job: () => Promise<string | undefined>) => {
    setTransferBusy(true); setNotice(null)
    try { setNotice((await job()) ?? null) } catch (e) {
      setNotice(requestErrorText(errorCode(e), t) ?? (errorMessage(e) || t("transfer.failed")))
    } finally { setTransferBusy(false) }
  }
  const exportCalendar = (c: CalendarInfo | null) => void transfer(async () => { await downloadCalendar(c?.id ?? null, c?.name ?? null); return t("transfer.exported", { file: exportFileName(c?.name ?? null) }) })
  const importFile = (c: CalendarInfo, file: File) => void transfer(async () => {
    const result = await importCalendarFile(c.id, file)
    reloadEvents()
    return importMessage(result, t)
  })
  const newOn = (day: string, time?: string, allDay?: boolean) => {
    // Nur Abos (z. B. Schulferien): Termine gehören in einen eigenen Kalender – sagen, statt einen leeren Dialog zu öffnen.
    if (!hasLocalCalendar(base.calendars)) { setNotice(t(isAdmin ? "noLocalCalendarAdmin" : "noLocalCalendar")); return }
    setEditor({ kind: "new", day, time, allDay })
  }
  const openDay = (day: string) => { setAnchor(new Date(`${day}T12:00:00`)); setMode("day") }
  const calendars = base.calendars
  const noCalendars = !base.loading && base.problem === "none" && calendars.length === 0

  let body: React.ReactNode
  if (base.problem === "vault" || ev.problem === "vault") {
    body = <Notice title={t("vaultTitle")} hint={t("vaultHint")} action={t("retry")} onAction={reloadAll} />
  } else if (base.problem === "failed") {
    body = <Notice title={t("error")} action={t("retry")} onAction={reloadAll} />
  } else if (base.problem === "notLinked" || (base.me && !linked && !isAdmin)) {
    body = <Notice title={t("notLinkedTitle")} hint={t("notLinkedHint")} />
  } else if (!base.me || base.loading) {
    body = <p className="py-10 text-center text-sm text-[#9aa7bc]">{t("loading")}</p>
  } else if (!linked || noCalendars) {
    body = isAdmin
      ? <Notice title={linked ? t("setupFirstTitle") : t("adminNotLinkedTitle")} hint={linked ? t("setupFirstHint") : t("adminNotLinkedHint")}
          action={t("setupFirstButton")} onAction={() => setSetup(true)} />
      : <Notice {...memberNoticeKeys(linked, t)} />
  } else {
    body = (
      <div className="flex min-h-0 flex-1">
        <aside className={`${sideOpen ? "block" : "hidden"} absolute inset-y-0 left-0 z-20 w-64 border-r border-s-rand bg-s-box lg:static lg:block lg:w-60 lg:shrink-0`}>
          <Sidebar calendars={calendars} persons={base.persons} hidden={hiddenIds} personIds={personIds} isAdmin={isAdmin}
            onToggleCalendar={toggleCalendar} onPersons={setPersonIds} onSetup={() => { setSetup(true); setSideOpen(false) }}
            onExport={exportCalendar} onImport={importFile} transferBusy={transferBusy} />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <CalendarToolbar mode={ev.view} anchor={anchor} narrow={narrow} onMode={setMode}
            onShift={(dir) => setAnchor(shift(ev.view, anchor, dir))} onToday={() => setAnchor(familyNow(tz))}
            onNew={() => newOn(iso(anchor) > todayKey || ev.view === "day" ? iso(anchor) : todayKey)} onToggleSide={() => setSideOpen(!sideOpen)} />
          <TodayTile today={today} events={filterEvents(todayEvents, hiddenIds, personIds)} calendars={calendars}
            onOpen={(e) => setEditor({ kind: "open", event: e })} onOpenDay={openDay} />
          {ev.problem === "failed" && <p role="alert" className="border-b border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{t("loadError")}</p>}
          {notice && (
            <div role="status" className="flex items-center gap-3 border-b border-amber-300/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
              <span className="flex-1">{notice}</span>
              <AdminAction onClick={() => setNotice(null)}>{t("dialog.close")}</AdminAction>
            </div>
          )}
          {ev.truncated && <p className="border-b border-s-rand bg-s-innen px-3 py-2 text-xs text-[#9aa7bc]">{t("truncated")}</p>}
          {ev.events.length > 0 && shown.length === 0 && (
            <div className="flex flex-wrap items-center gap-3 border-b border-s-rand bg-s-innen px-3 py-2 text-xs text-[#c5d2e6]">
              <span>{t("filteredAway")}</span>
              <AdminAction onClick={() => { setHidden([]); saveHidden([]); setPersonIds([]) }}>{t("resetFilter")}</AdminAction>
            </div>
          )}
          {ev.events.length === 0 && ev.problem === "none" && (
            <div className="border-b border-s-rand bg-s-box">
              <EmptyState src={leerBild} title={t("emptyTitle")} hint={t("emptyHint")} size={88} className="!py-4">
                <AdminAction tone="primary" onClick={() => newOn(todayKey)}>{t("firstEvent")}</AdminAction>
              </EmptyState>
            </div>
          )}
          {ev.view === "month" && <MonthView anchor={anchor} events={shown} calendars={calendars}
            onOpen={(e) => setEditor({ kind: "open", event: e })} onNewOn={(d) => newOn(d)} onOpenDay={openDay} today={today} />}
          {(ev.view === "week" || ev.view === "day") && <TimeGridView mode={ev.view} anchor={anchor} events={shown} calendars={calendars}
            onOpen={(e) => setEditor({ kind: "open", event: e })} onNewAt={(d, time) => newOn(d, time ?? undefined, time === null)} timeZone={tz} />}
          {ev.view === "list" && <AgendaView from={ev.from} to={ev.to} events={shown} calendars={calendars}
            onOpen={(e) => setEditor({ kind: "open", event: e })} onNewOn={(d) => newOn(d)} today={today} />}
        </div>
      </div>
    )
  }

  return (
    <CockpitShell title={t("title")} className="flex h-full min-h-0 flex-col overflow-hidden bg-[rgb(var(--hh-s-grund,8_11_17))]" hideHeader>
      <CockpitTopbar active="/familie" context={t("subtitle")} />
      <main className="relative flex min-h-0 flex-1 flex-col p-[10px]">
        <div className="relative mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col overflow-hidden rounded-[6px] border border-s-rand bg-s-box">{body}</div>
      </main>
      {editor && (
        <EventEditor key={JSON.stringify(editor.kind === "new" ? editor : [editor.event.id, editor.event.occurrence_key])} request={editor}
          calendars={calendars} persons={base.persons} mePersonId={base.me?.person?.id ?? null}
          onClose={() => setEditor(null)} onChanged={(n) => { setNotice(n ?? null); reloadEvents() }} />
      )}
      {setup && <SetupPanel persons={base.persons} calendars={calendars} timeZone={tz} onChanged={reloadAll} onClose={() => setSetup(false)} />}
    </CockpitShell>
  )
}

function Notice({ title, hint, action, onAction }: { title: string; hint?: string; action?: string; onAction?: () => void }) {
  return (
    <div className="grid flex-1 place-items-center overflow-y-auto p-6">
      <EmptyState src={leerBild} title={title} hint={hint}>
        {action && onAction && <AdminAction tone="primary" onClick={onAction}>{action}</AdminAction>}
      </EmptyState>
    </div>
  )
}
