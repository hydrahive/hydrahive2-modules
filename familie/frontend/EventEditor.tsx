import { useState } from "react"
import { useTranslation } from "react-i18next"
import { AdminConfirmDialog } from "@/features/cockpit/admin/ui"
import { errorMessage, familieApi } from "./api"
import { isSubscription } from "./abo"
import { EventDialog } from "./EventDialog"
import {
  blankForm, formFromEvent, seriesDropsExceptions, seriesFieldsChanged, toCreateBody, toOccurrenceBody, toSeriesBody, toUpdateBody, validateForm,
  type EventForm,
} from "./eventForm"
import { SeriesChoiceDialog } from "./SeriesChoiceDialog"
import type { CalendarInfo, FamilyEvent, Person } from "./types"

export type EditorRequest =
  | { kind: "new"; day: string; time?: string; allDay?: boolean }
  | { kind: "open"; event: FamilyEvent }

interface Props {
  request: EditorRequest
  calendars: CalendarInfo[]
  persons: Person[]
  mePersonId: number | null
  onClose: () => void
  /** Etwas wurde gespeichert oder gelöscht: Termine neu laden; `notice` ist eine Meldung für die Seite. */
  onChanged: (notice?: string) => void
}

type Step = "form" | "series-save" | "series-delete" | "confirm-delete"

/** Ein Termin-Dialog samt Rückfragen. Hält Formular, Speichern, Löschen und die Serien-Wahl zusammen. */
export function EventEditor({ request, calendars, persons, mePersonId, onClose, onChanged }: Props) {
  const { t } = useTranslation("familie")
  const original = request.kind === "open" ? request.event : null
  const [form, setForm] = useState<EventForm>(() =>
    original ? formFromEvent(original)
      : blankForm(request.kind === "new" ? request.day : "", {
        time: request.kind === "new" ? request.time : undefined, allDay: request.kind === "new" ? (request.allDay ?? false) : false,
        calendarId: calendars.find((c) => !isSubscription(c))?.id ?? null, personId: mePersonId }))
  const [step, setStep] = useState<Step>("form")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fromSubscription = original !== null && calendars.some((c) => c.id === original.calendar_id && isSubscription(c))
  const recurring = original?.recurring === true && original.occurrence_key !== null
  const key = original?.occurrence_key ?? ""

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { const notice = await job(); onChanged(typeof notice === "string" ? notice : undefined); onClose() } catch (e) {
      setError(errorMessage(e) || t("dialog.saveFailed")); setStep("form")
    } finally { setBusy(false) }
  }

  const save = () => {
    if (validateForm(form)) return
    if (!original) return void run(() => familieApi.createEvent(toCreateBody(form)))
    if (recurring) return setStep("series-save")
    const body = toUpdateBody(form, original)
    if (Object.keys(body).length === 0) return onClose()
    void run(() => familieApi.updateEvent(original.id, body))
  }

  const saveOnly = () => run(async () => {
    const body = toOccurrenceBody(form, original!)
    if (Object.keys(body).length > 0) await familieApi.moveOccurrence(original!.id, key, body)
  })

  const saveAll = () => run(async () => {
    const master = await familieApi.event(original!.id)
    const body = toSeriesBody(form, original!, master)
    if (Object.keys(body).length === 0) return
    const res = await familieApi.updateEvent(original!.id, body)
    const n = res?.exceptions_dropped ?? 0
    return n > 0 ? t("exceptionsDropped", { n }) : undefined
  })

  const remove = () => setStep(recurring ? "series-delete" : "confirm-delete")

  return (
    <>
      <EventDialog
        form={form} onForm={setForm} isNew={!original} readOnly={original ? !original.mine || fromSubscription : false} fromSubscription={fromSubscription}
        calendars={calendars.filter((c) => !isSubscription(c) || c.id === original?.calendar_id)} persons={persons} busy={busy} error={error} onSave={save} onClose={onClose}
        onDelete={original ? remove : undefined}
        onRestore={original?.moved ? () => run(() => familieApi.restoreOccurrence(original.id, key)) : undefined}
      />
      {step === "series-save" && original && (
        <SeriesChoiceDialog mode="edit" busy={busy} onlyDisabled={seriesFieldsChanged(form, original)}
          dropsExceptions={seriesDropsExceptions(form, original)}
          onOnly={() => void saveOnly()} onAll={() => void saveAll()} onClose={() => setStep("form")} />
      )}
      {step === "series-delete" && original && (
        <SeriesChoiceDialog mode="delete" busy={busy}
          onOnly={() => void run(() => familieApi.cancelOccurrence(original.id, key))}
          onAll={() => void run(() => familieApi.deleteEvent(original.id))} onClose={() => setStep("form")} />
      )}
      {step === "confirm-delete" && original && (
        <AdminConfirmDialog title={t("dialog.deleteTitle")} confirmLabel={t("dialog.delete")} cancelLabel={t("dialog.cancel")} busy={busy}
          onConfirm={() => void run(() => familieApi.deleteEvent(original.id))} onClose={() => setStep("form")}>
          {t("dialog.deleteConfirm", { title: original.title })}
        </AdminConfirmDialog>
      )}
    </>
  )
}
