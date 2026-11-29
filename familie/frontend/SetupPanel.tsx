import { useEffect, useState } from "react"
import { Plus, Settings2, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { api } from "@/shared/api-client"
import { AdminAction, AdminConfirmDialog, AdminDialog, AdminField, adminInputClass } from "@/features/cockpit/admin/ui"
import { errorCode, errorMessage, familieApi } from "./api"
import { ColorDots } from "./ColorDots"
import { isSubscription, requestErrorText } from "./abo"
import { PALETTE } from "./EventDialog"
import { SubscriptionSection } from "./SubscriptionSection"
import type { CalendarInfo, Person } from "./types"

interface UserRow { user_id: string; username: string; role: string }

interface Props {
  persons: Person[]
  calendars: CalendarInfo[]
  /** Zeitzone der Familie für den „Stand“ der Abos. */
  timeZone?: string
  onChanged: () => void
  onClose: () => void
}

type Pending = { kind: "person"; item: Person } | { kind: "calendar"; item: CalendarInfo }

const colorInput = "h-9 w-10 shrink-0 cursor-pointer rounded-[4px] border border-s-rand bg-s-tief p-0.5"

/** „Familie einrichten“: Personen (Name, Farbe, Konto) und Kalender. Nur für Admins sichtbar. */
export function SetupPanel({ persons, calendars, timeZone, onChanged, onClose }: Props) {
  const { t } = useTranslation("familie")
  const [users, setUsers] = useState<UserRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [newPerson, setNewPerson] = useState({ name: "", color: PALETTE[persons.length % PALETTE.length] })
  const [newCalendar, setNewCalendar] = useState({ name: "", color: PALETTE[calendars.length % PALETTE.length] })

  useEffect(() => { api.get<UserRow[]>("/users").then(setUsers).catch(() => setUsers([])) }, [])

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await job(); onChanged() } catch (e) {
      const code = errorCode(e)
      // Bekannte Codes als Klartext (z. B. calendar_has_foreign_events), nie der rohe Code (Review 3a263a79).
      setError(code === "user_already_linked" ? t("setup.accountTaken")
        : requestErrorText(code, t) ?? (errorMessage(e) || t("setup.saveFailed")))
    } finally { setBusy(false) }
  }

  const addPerson = () => newPerson.name.trim() && run(async () => {
    await familieApi.createPerson({ name: newPerson.name.trim(), color: newPerson.color })
    setNewPerson({ name: "", color: PALETTE[(persons.length + 1) % PALETTE.length] })
  })
  const addCalendar = () => newCalendar.name.trim() && run(async () => {
    await familieApi.createCalendar({ name: newCalendar.name.trim(), color: newCalendar.color })
    setNewCalendar({ name: "", color: PALETTE[(calendars.length + 1) % PALETTE.length] })
  })
  const rename = (p: Person, name: string) => name.trim() && name.trim() !== p.name && run(() => familieApi.updatePerson(p.id, { name: name.trim() }))
  const link = (p: Person, userId: string) =>
    run(() => familieApi.updatePerson(p.id, userId ? { user_id: userId } : { unlink: true }))

  const section = "mb-2 text-sm font-black text-[#e8eef8]"
  return (
    <>
      <AdminDialog
        title={t("setup.title")} eyebrow={t("familie")} icon={<Settings2 size={16} />} onClose={onClose} closeLabel={t("dialog.close")}
        maxWidthClass="max-w-2xl" footer={<AdminAction tone="primary" onClick={onClose}>{t("setup.done")}</AdminAction>}
      >
        <p className="mb-5 text-sm text-[#9aa7bc]">{t("setup.intro")}</p>

        <h3 className={section}>{t("setup.people")}</h3>
        <p className="mb-3 text-xs text-[#9aa7bc]">{t("setup.peopleHint")}</p>
        <ul className="mb-3 space-y-2">
          {persons.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-[4px] border border-s-rand bg-s-innen p-2">
              <input type="color" value={p.color} disabled={busy} aria-label={t("setup.color")} className={colorInput}
                onChange={(e) => run(() => familieApi.updatePerson(p.id, { color: e.target.value }))} />
              <input defaultValue={p.name} disabled={busy} maxLength={80} aria-label={t("setup.name")} className={`${adminInputClass} !w-40 flex-1`}
                onBlur={(e) => rename(p, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur() }} />
              <select value={p.user_id ?? ""} disabled={busy} aria-label={t("setup.account")} className={`${adminInputClass} !w-44`} onChange={(e) => link(p, e.target.value)}>
                <option value="">{t("setup.noAccount")}</option>
                {users.map((u) => <option key={u.user_id} value={u.user_id}>{u.username}</option>)}
              </select>
              <AdminAction tone="danger" disabled={busy} onClick={() => setPending({ kind: "person", item: p })} aria-label={t("setup.remove")} title={t("setup.remove")}>
                <Trash2 size={13} />
              </AdminAction>
            </li>
          ))}
        </ul>
        <div className="mb-6 rounded-[4px] border border-dashed border-s-rand p-3">
          <div className="flex flex-wrap items-end gap-2">
            <AdminField label={t("setup.name")} className="min-w-40 flex-1">
              <input className={adminInputClass} value={newPerson.name} maxLength={80} disabled={busy}
                onChange={(e) => setNewPerson({ ...newPerson, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") addPerson() }} />
            </AdminField>
            <AdminAction tone="primary" disabled={busy || !newPerson.name.trim()} onClick={addPerson} className="h-[38px]"><Plus size={14} />{t("setup.addPerson")}</AdminAction>
          </div>
          <div className="mt-2"><ColorDots value={newPerson.color} colors={PALETTE} label={t("setup.color")} onChange={(color) => setNewPerson({ ...newPerson, color })} /></div>
        </div>

        <h3 className={section}>{t("setup.calendars")}</h3>
        <p className="mb-3 text-xs text-[#9aa7bc]">{t("setup.calendarsHint")}</p>
        <ul className="mb-3 space-y-2">
          {calendars.filter((c) => !isSubscription(c)).map((c) => (
            <li key={c.id} className="flex items-center gap-2 rounded-[4px] border border-s-rand bg-s-innen p-2">
              <input type="color" value={c.color} disabled={busy} aria-label={t("setup.color")} className={colorInput}
                onChange={(e) => run(() => familieApi.updateCalendar(c.id, { color: e.target.value }))} />
              <input defaultValue={c.name} disabled={busy} maxLength={80} aria-label={t("setup.name")} className={`${adminInputClass} flex-1`}
                onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== c.name && run(() => familieApi.updateCalendar(c.id, { name: e.target.value.trim() }))}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur() }} />
              <AdminAction tone="danger" disabled={busy} onClick={() => setPending({ kind: "calendar", item: c })} aria-label={t("setup.remove")} title={t("setup.remove")}>
                <Trash2 size={13} />
              </AdminAction>
            </li>
          ))}
        </ul>
        <div className="rounded-[4px] border border-dashed border-s-rand p-3">
          <div className="flex flex-wrap items-end gap-2">
            <AdminField label={t("setup.name")} className="min-w-40 flex-1">
              <input className={adminInputClass} value={newCalendar.name} maxLength={80} disabled={busy}
                onChange={(e) => setNewCalendar({ ...newCalendar, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") addCalendar() }} />
            </AdminField>
            <AdminAction tone="primary" disabled={busy || !newCalendar.name.trim()} onClick={addCalendar} className="h-[38px]"><Plus size={14} />{t("setup.addCalendar")}</AdminAction>
          </div>
          <div className="mt-2"><ColorDots value={newCalendar.color} colors={PALETTE} label={t("setup.color")} onChange={(color) => setNewCalendar({ ...newCalendar, color })} /></div>
        </div>

        <SubscriptionSection subscriptions={calendars.filter(isSubscription)} calendarCount={calendars.length} timeZone={timeZone}
          onChanged={onChanged} onRemove={(c) => setPending({ kind: "calendar", item: c })} />

        {error && <p role="alert" className="mt-4 rounded-[4px] border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
      </AdminDialog>

      {pending && (
        <AdminConfirmDialog
          title={t("setup.remove")} confirmLabel={t("setup.remove")} cancelLabel={t("dialog.cancel")} busy={busy} onClose={() => setPending(null)}
          onConfirm={async () => {
            const p = pending
            await run(() => (p.kind === "person" ? familieApi.deletePerson(p.item.id) : familieApi.deleteCalendar(p.item.id)))
            setPending(null)
          }}
        >
          {pending.kind === "person" ? t("setup.removePersonConfirm", { name: pending.item.name }) : t("setup.removeCalendarConfirm", { name: pending.item.name })}
        </AdminConfirmDialog>
      )}
    </>
  )
}
