import { useState } from "react"
import { AlertTriangle, CheckCircle2, Plus, RefreshCw, Rss, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AdminAction, AdminField, adminInputClass } from "@/features/cockpit/admin/ui"
import { fetchErrorText, fetchStamp, hostOf, requestErrorText } from "./abo"
import { errorCode, errorMessage, familieApi } from "./api"
import { ColorDots } from "./ColorDots"
import { PALETTE } from "./EventDialog"
import type { CalendarInfo } from "./types"

interface Props {
  /** Nur Abo-Kalender (kind = subscription). */
  subscriptions: CalendarInfo[]
  /** Zahl aller Kalender, nur für die Startfarbe. */
  calendarCount: number
  timeZone?: string
  onChanged: () => void
  onRemove: (c: CalendarInfo) => void
}

/** „Kalender abonnieren“: eine iCal-Adresse eintragen, HydraHive holt sie regelmäßig und zeigt sie nur lesend. Nur für Admins.
 *  Die gespeicherte Adresse wird nie angezeigt (nur der Rechnername); sie steht nur im Eingabefeld beim Anlegen. */
export function SubscriptionSection({ subscriptions, calendarCount, timeZone, onChanged, onRemove }: Props) {
  const { t, i18n } = useTranslation("familie")
  const [draft, setDraft] = useState({ name: "", url: "", color: PALETTE[calendarCount % PALETTE.length] })
  const [busyId, setBusyId] = useState<number | "new" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  const fail = (e: unknown) => setError(requestErrorText(errorCode(e), t) ?? (errorMessage(e) || t("setup.saveFailed")))
  const valid = draft.name.trim() !== "" && draft.url.trim() !== ""

  const refresh = async (id: number, quiet = false) => {
    if (!quiet) { setBusyId(id); setError(null); setInfo(null) }
    try {
      const r = await familieApi.refreshCalendar(id)
      if (r.ok) setInfo(t("abo.refreshed", { neu: r.neu ?? 0, aktualisiert: r.aktualisiert ?? 0, entfernt: r.entfernt ?? 0 }))
      else setError(fetchErrorText(r.error ?? "", t))
      onChanged()
    } catch (e) { fail(e) } finally { if (!quiet) setBusyId(null) }
  }

  const add = async () => {
    if (!valid) return
    setBusyId("new"); setError(null); setInfo(null)
    try {
      const cal = await familieApi.createCalendar({ name: draft.name.trim(), color: draft.color, kind: "subscription", url: draft.url.trim() })
      setDraft({ name: "", url: "", color: PALETTE[(calendarCount + 1) % PALETTE.length] })
      onChanged()
      await refresh(cal.id, true)                           // gleich einmal abholen, damit man sofort etwas sieht
    } catch (e) { fail(e) } finally { setBusyId(null) }
  }

  const disabled = busyId !== null
  return (
    <>
      <h3 className="mb-2 mt-6 text-sm font-black text-[#e8eef8]">{t("abo.title")}</h3>
      <p className="mb-3 text-xs text-[#9aa7bc]">{t("abo.hint")}</p>
      {subscriptions.length > 0 && (
        <ul className="mb-3 space-y-2" aria-label={t("abo.listLabel")}>
          {subscriptions.map((c) => {
            const stamp = fetchStamp(c.last_fetch, i18n.language, timeZone)
            const partial = c.last_error?.startsWith("partial_errors:") === true
            return (
              <li key={c.id} className="rounded-[4px] border border-s-rand bg-s-innen p-2">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 shrink-0 rounded-[3px]" style={{ backgroundColor: c.color }} />
                  <Rss size={13} className="shrink-0 text-[#9aa7bc]" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#e8eef8]">{c.name}</span>
                  {hostOf(c.url) && <span className="hidden max-w-40 truncate text-[11px] text-[#9aa7bc] sm:inline">{hostOf(c.url)}</span>}
                  <AdminAction disabled={disabled} onClick={() => void refresh(c.id)} aria-label={t("abo.refreshOne", { name: c.name })} title={t("abo.refreshOne", { name: c.name })}>
                    <RefreshCw size={13} className={busyId === c.id ? "animate-spin" : ""} />{t("abo.refresh")}
                  </AdminAction>
                  <AdminAction tone="danger" disabled={disabled} onClick={() => onRemove(c)} aria-label={t("setup.removeOne", { name: c.name })} title={t("setup.removeOne", { name: c.name })}>
                    <Trash2 size={13} />
                  </AdminAction>
                </div>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-[11px] text-[#9aa7bc]">
                  {stamp ? <span className="inline-flex items-center gap-1"><CheckCircle2 size={12} className="text-emerald-300" aria-hidden />{t("abo.stand", { when: stamp })}</span>
                    : <span>{t("abo.never")}</span>}
                  {c.last_error && (
                    <span role="status" className={`inline-flex items-center gap-1 ${partial ? "text-amber-200" : "text-rose-200"}`}>
                      <AlertTriangle size={12} aria-hidden />{fetchErrorText(c.last_error, t)}
                    </span>
                  )}
                </p>
              </li>
            )
          })}
        </ul>
      )}
      <div className="rounded-[4px] border border-dashed border-s-rand p-3">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <AdminField label={t("setup.name")}>
            <input className={adminInputClass} value={draft.name} maxLength={80} disabled={disabled}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </AdminField>
          <AdminField label={t("abo.url")}>
            {/* Kein <a>, kein Link: die Adresse bleibt im Formular. Kein Autovervollständigen, keine Rechtschreibhilfe. */}
            <input className={adminInputClass} value={draft.url} maxLength={2048} disabled={disabled} type="url" inputMode="url"
              autoComplete="off" spellCheck={false} autoCapitalize="off" placeholder="https://… / webcal://…"
              onChange={(e) => setDraft({ ...draft, url: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void add() }} />
          </AdminField>
        </div>
        <p className="mt-1.5 text-[11px] leading-relaxed text-amber-100/90">{t("abo.secretWarning")}</p>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <ColorDots value={draft.color} colors={PALETTE} label={t("setup.color")} onChange={(color) => setDraft({ ...draft, color })} />
          <AdminAction tone="primary" disabled={disabled || !valid} onClick={() => void add()} className="h-[38px]"><Plus size={14} />{t("abo.add")}</AdminAction>
        </div>
      </div>
      {info && <p role="status" className="mt-3 rounded-[4px] border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">{info}</p>}
      {error && <p role="alert" className="mt-3 rounded-[4px] border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
    </>
  )
}
