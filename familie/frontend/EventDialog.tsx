import { useState } from "react"
import { CalendarDays, Check, ChevronDown, ChevronUp, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { AdminAction, AdminDialog, AdminField, AdminToggle, adminInputClass } from "@/features/cockpit/admin/ui"
import { colorLabel } from "./colors"
import { moveStart, validateForm, type EventForm } from "./eventForm"
import { dayCodeOf } from "./recurrence"
import { PersonChips } from "./PersonChips"
import { RepeatPicker } from "./RepeatPicker"
import { VisibilityPicker } from "./VisibilityPicker"
import type { CalendarInfo, Person } from "./types"

export const PALETTE = ["#69d7ff", "#4ade80", "#facc15", "#fb923c", "#f87171", "#f472b6", "#2dd4bf", "#a3e635", "#94a3b8"]

interface Props {
  form: EventForm
  onForm: (f: EventForm) => void
  isNew: boolean
  readOnly: boolean
  /** Termin kommt aus einem Abo-Kalender: nur lesend, mit eigenem Hinweis. */
  fromSubscription?: boolean
  calendars: CalendarInfo[]
  persons: Person[]
  busy: boolean
  error: string | null
  onSave: () => void
  onDelete?: () => void
  /** Verschobenen Termin einer Serie auf den Serien-Platz zurücksetzen. */
  onRestore?: () => void
  onClose: () => void
}

export function EventDialog({ form, onForm, isNew, readOnly, fromSubscription = false, calendars, persons, busy, error, onSave, onDelete, onRestore, onClose }: Props) {
  const { t } = useTranslation("familie")
  const [more, setMore] = useState(!isNew)
  const set = (patch: Partial<EventForm>) => onForm({ ...form, ...patch })
  const problem = validateForm(form)
  const shownError = error ?? (problem && form.title !== "" ? t(`dialog.${problem}`) : null)
  const dis = readOnly || busy

  const footer = (
    <>
      {onRestore && !readOnly && <AdminAction onClick={onRestore} disabled={busy}>{t("dialog.restore")}</AdminAction>}
      {onDelete && !readOnly && (
        <AdminAction tone="danger" onClick={onDelete} disabled={busy} className="mr-auto"><Trash2 size={13} />{t("dialog.delete")}</AdminAction>
      )}
      <AdminAction onClick={onClose} disabled={busy}>{readOnly ? t("dialog.close") : t("dialog.cancel")}</AdminAction>
      {!readOnly && (
        <AdminAction tone="primary" onClick={onSave} disabled={busy || problem !== null}>
          <Check size={13} />{busy ? t("dialog.saving") : t("dialog.save")}
        </AdminAction>
      )}
    </>
  )

  return (
    <AdminDialog
      title={isNew ? t("dialog.newTitle") : t("dialog.editTitle")} eyebrow={t("familie")} icon={<CalendarDays size={16} />}
      onClose={busy ? undefined : onClose} closeLabel={t("dialog.close")} maxWidthClass="max-w-xl" footer={footer}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!dis && !problem) onSave() }}>
        <AdminField label={t("dialog.title")}>
          <input
            className={`${adminInputClass} !py-2.5 !text-base font-semibold`} value={form.title} disabled={dis} maxLength={200}
            placeholder={t("dialog.titlePlaceholder")} autoFocus={isNew} onChange={(e) => set({ title: e.target.value })}
          />
        </AdminField>

        <AdminToggle label={t("dialog.allDay")} checked={form.allDay} disabled={dis} onChange={(e) => set({ allDay: e.target.checked })} />

        <div className="grid grid-cols-2 gap-3">
          <AdminField label={form.allDay ? t("dialog.from") : `${t("dialog.from")} · ${t("dialog.date")}`}>
            <input type="date" className={adminInputClass} value={form.startDate} disabled={dis} required
              onChange={(e) => e.target.value && onForm(moveStart(form, e.target.value, form.startTime))} />
          </AdminField>
          {!form.allDay ? (
            <AdminField label={t("dialog.time")}>
              <input type="time" className={adminInputClass} value={form.startTime} disabled={dis} required
                onChange={(e) => e.target.value && onForm(moveStart(form, form.startDate, e.target.value))} />
            </AdminField>
          ) : <div />}
          <AdminField label={form.allDay ? t("dialog.to") : `${t("dialog.to")} · ${t("dialog.date")}`}>
            <input type="date" className={adminInputClass} value={form.endDate} disabled={dis} min={form.startDate} required
              onChange={(e) => e.target.value && set({ endDate: e.target.value })} />
          </AdminField>
          {!form.allDay ? (
            <AdminField label={t("dialog.time")}>
              <input type="time" className={adminInputClass} value={form.endTime} disabled={dis} required
                onChange={(e) => e.target.value && set({ endTime: e.target.value })} />
            </AdminField>
          ) : <div />}
        </div>

        <AdminField label={t("dialog.location")}>
          <input className={adminInputClass} value={form.location} disabled={dis} maxLength={300} onChange={(e) => set({ location: e.target.value })} />
        </AdminField>

        <div>
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa7bc]">{t("dialog.people")}</p>
          {persons.length === 0 ? <p className="text-xs text-[#9aa7bc]">{t("dialog.noPeople")}</p> : (
            <fieldset disabled={dis} className="disabled:opacity-60">
              <PersonChips persons={persons} selected={form.personIds} onChange={(personIds) => set({ personIds })} />
            </fieldset>
          )}
          <p className="mt-1.5 text-[11px] text-[#9aa7bc]">{t("dialog.peopleHint")}</p>
        </div>

        <div>
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa7bc]">{t("dialog.repeat")}</p>
          <fieldset disabled={dis} className="disabled:opacity-60">
            <RepeatPicker value={form.repeat} startDay={dayCodeOf(form.startDate)} onChange={(repeat) => set({ repeat })} />
          </fieldset>
        </div>

        <button type="button" onClick={() => setMore(!more)} aria-expanded={more}
          className="flex items-center gap-1 text-xs font-bold text-[#69d7ff] hover:text-[#8fe3ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45">
          {more ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{more ? t("dialog.less") : t("dialog.more")}
        </button>

        {more && (
          <div className="space-y-4">
            <AdminField label={t("dialog.calendar")}>
              <select className={adminInputClass} value={form.calendarId ?? ""} disabled={dis}
                onChange={(e) => set({ calendarId: e.target.value ? Number(e.target.value) : null })}>
                {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </AdminField>
            <div>
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa7bc]">{t("dialog.color")}</p>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("dialog.color")}>
                <button type="button" aria-pressed={form.color === null} disabled={dis} onClick={() => set({ color: null })}
                  className={`rounded-[4px] border px-2.5 py-1 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 ${
                    form.color === null ? "border-[#69d7ff]/50 bg-[#163248] text-[#c8f2ff]" : "border-s-rand bg-s-innen text-[#9aa7bc] hover:text-[#e8eef8]"}`}>
                  {t("dialog.colorAuto")}
                </button>
                {PALETTE.map((c) => (
                  <button key={c} type="button" aria-label={colorLabel(c, t)} aria-pressed={form.color === c} disabled={dis} onClick={() => set({ color: c })}
                    className={`grid h-7 w-7 place-items-center rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 ${form.color === c ? "border-[#e8eef8]" : "border-transparent"}`}
                    style={{ backgroundColor: c }}>
                    {form.color === c && <Check size={13} strokeWidth={4} className="text-[#07121c]" />}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-[#9aa7bc]">{t("dialog.colorAutoHint")}</p>
            </div>
            <div>
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa7bc]">{t("dialog.visibility")}</p>
              <fieldset disabled={dis} className="disabled:opacity-60">
                <VisibilityPicker value={form.visibility} onChange={(visibility) => set({ visibility })} />
              </fieldset>
            </div>
            <AdminField label={t("dialog.note")}>
              <textarea className={`${adminInputClass} min-h-20 resize-y`} value={form.note} disabled={dis} maxLength={5000} onChange={(e) => set({ note: e.target.value })} />
            </AdminField>
          </div>
        )}

        {readOnly && <p className="rounded-[4px] border border-s-rand bg-s-innen px-3 py-2 text-xs text-[#9aa7bc]">{fromSubscription ? t("dialog.fromSubscription") : t("dialog.readOnly")}</p>}
        {shownError && <p role="alert" className="rounded-[4px] border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{shownError}</p>}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </AdminDialog>
  )
}
