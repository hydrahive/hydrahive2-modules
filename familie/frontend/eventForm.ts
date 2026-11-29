/** Formular-Logik des Termin-Dialogs: Startwerte, Prüfung und die Bodys für Anlegen und Ändern. Ohne React. */
import { plusHour } from "./dates"
import { buildRule, dayCodeOf, NO_REPEAT, parseRule, type RepeatChoice } from "./recurrence"
import type { EventBody, FamilyEvent, Visibility } from "./types"

export interface EventForm {
  title: string
  allDay: boolean
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  location: string
  note: string
  personIds: number[]
  calendarId: number | null
  color: string | null
  visibility: Visibility
  repeat: RepeatChoice
}

export type FormError = "titleRequired" | "calendarRequired" | "endBeforeStart"

/** Neuer Termin am Tag `day`; `time` (HH:MM) kommt vom Klick ins Zeitraster, sonst 09:00. */
export function blankForm(day: string, opts: { time?: string; allDay?: boolean; calendarId: number | null; personId?: number | null }): EventForm {
  const start = `${day}T${opts.time ?? "09:00"}`
  const end = plusHour(start)
  return {
    title: "", allDay: opts.allDay ?? false,
    startDate: day, startTime: start.slice(11, 16), endDate: day, endTime: end.slice(11, 16),
    location: "", note: "", personIds: opts.personId != null ? [opts.personId] : [],
    calendarId: opts.calendarId, color: null, visibility: "all", repeat: { ...NO_REPEAT },
  }
}

/** Formular aus einem vorhandenen Termin (bei Serien: dem Stammtermin, wenn „Ganze Serie“). */
export function formFromEvent(e: FamilyEvent): EventForm {
  const allDay = e.all_day
  const startDate = allDay ? e.start_date! : e.start_local!.slice(0, 10)
  const endDate = allDay ? e.end_date! : e.end_local!.slice(0, 10)
  return {
    title: e.title, allDay, startDate, startTime: allDay ? "09:00" : e.start_local!.slice(11, 16),
    endDate, endTime: allDay ? "10:00" : e.end_local!.slice(11, 16),
    location: e.location, note: e.note, personIds: e.persons.map((p) => p.id), calendarId: e.calendar_id,
    color: e.color, visibility: e.visibility, repeat: parseRule(e.rrule),
  }
}

export function validateForm(f: EventForm): FormError | null {
  if (!f.title.trim()) return "titleRequired"
  if (f.calendarId == null) return "calendarRequired"
  if (f.allDay ? f.endDate < f.startDate : `${f.endDate}T${f.endTime}` < `${f.startDate}T${f.startTime}`) return "endBeforeStart"
  return null
}

/** Beginn verschoben: das Ende wandert mit, damit die Dauer gleich bleibt. */
export function moveStart(f: EventForm, startDate: string, startTime: string): EventForm {
  const shiftMin = (d: string, t: string) => new Date(`${d}T${t}:00`).getTime()
  const delta = f.allDay ? 0 : shiftMin(startDate, startTime) - shiftMin(f.startDate, f.startTime)
  let { endDate, endTime } = f
  if (f.allDay) {
    const days = Math.round((new Date(`${f.endDate}T00:00:00`).getTime() - new Date(`${f.startDate}T00:00:00`).getTime()) / 864e5)
    const e = new Date(`${startDate}T00:00:00`)
    e.setDate(e.getDate() + days)
    endDate = `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}`
  } else if (!Number.isNaN(delta)) {
    const e = new Date(shiftMin(f.endDate, f.endTime) + delta)
    endDate = `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}`
    endTime = `${String(e.getHours()).padStart(2, "0")}:${String(e.getMinutes()).padStart(2, "0")}`
  }
  const repeat = f.repeat.freq === "weekly" && f.repeat.days.length === 1 && f.repeat.days[0] === dayCodeOf(f.startDate)
    ? { ...f.repeat, days: [dayCodeOf(startDate)] } : f.repeat
  return { ...f, startDate, startTime, endDate, endTime, repeat }
}

function timing(f: EventForm) {
  return f.allDay
    ? { all_day: true, start_date: f.startDate, end_date: f.endDate, start_local: null, end_local: null }
    : { all_day: false, start_local: `${f.startDate}T${f.startTime}`, end_local: `${f.endDate}T${f.endTime}`, start_date: null, end_date: null }
}

export function toCreateBody(f: EventForm): EventBody {
  return {
    calendar_id: f.calendarId!, title: f.title.trim(), ...timing(f), location: f.location.trim(), note: f.note,
    color: f.color, visibility: f.visibility, person_ids: f.personIds, rrule: buildRule(f.repeat),
  }
}

const sameIds = (a: number[], b: number[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join()

/** Nur geänderte Felder – Zeitfelder löschen im Backend die Ausnahmen einer Serie, also nur senden, wenn nötig. */
export function toUpdateBody(f: EventForm, orig: FamilyEvent): Record<string, unknown> {
  const o = formFromEvent(orig)
  const body: Record<string, unknown> = {}
  if (f.title.trim() !== o.title) body.title = f.title.trim()
  if (f.location.trim() !== o.location) body.location = f.location.trim()
  if (f.note !== o.note) body.note = f.note
  if (f.calendarId !== o.calendarId) body.calendar_id = f.calendarId
  if (f.visibility !== o.visibility) body.visibility = f.visibility
  if (!sameIds(f.personIds, o.personIds)) body.person_ids = f.personIds
  if (f.color !== o.color) { if (f.color) body.color = f.color; else body.clear_color = true }
  const rule = buildRule(f.repeat)
  if (rule !== (orig.rrule ?? null)) { if (rule) body.rrule = rule; else body.clear_rrule = true }
  const changed = f.allDay !== o.allDay || f.startDate !== o.startDate || f.endDate !== o.endDate ||
    (!f.allDay && (f.startTime !== o.startTime || f.endTime !== o.endTime))
  if (changed) Object.assign(body, timing(f))
  return body
}

/** „Nur dieser Termin“: Titel, Zeit, Ort, Notiz und Farbe; Personen, Sichtbarkeit, Kalender gehören der Serie. */
export function toOccurrenceBody(f: EventForm, orig: FamilyEvent): Record<string, string | null> {
  const o = formFromEvent(orig)
  const body: Record<string, string | null> = {}
  if (f.title.trim() !== o.title) body.title = f.title.trim()
  if (f.location.trim() !== o.location) body.location = f.location.trim()
  if (f.note !== o.note) body.note = f.note
  if (f.color !== o.color) body.color = f.color
  if (f.allDay) {
    if (f.startDate !== o.startDate || f.endDate !== o.endDate) Object.assign(body, { start_date: f.startDate, end_date: f.endDate })
  } else if (f.startDate !== o.startDate || f.startTime !== o.startTime || f.endDate !== o.endDate || f.endTime !== o.endTime) {
    Object.assign(body, { start_local: `${f.startDate}T${f.startTime}`, end_local: `${f.endDate}T${f.endTime}` })
  }
  return body
}

const wall = (text: string) => Date.UTC(+text.slice(0, 4), +text.slice(5, 7) - 1, +text.slice(8, 10),
  text.length > 10 ? +text.slice(11, 13) : 0, text.length > 10 ? +text.slice(14, 16) : 0)
const wallText = (ms: number, withTime: boolean) => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, "0")
  const day = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
  return withTime ? `${day}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : day
}

/**
 * „Ganze Serie“ bei geänderter Zeit: Das Formular zeigt ein Vorkommen, geändert werden muss der Stammtermin.
 * Die Verschiebung des Beginns gegenüber dem Vorkommen wird auf den Stammtermin übertragen, die Dauer kommt aus dem Formular.
 * Gibt nichts zurück, wenn sich die Zeit nicht geändert hat.
 */
function seriesTimeBody(f: EventForm, occ: FamilyEvent, master: FamilyEvent): Record<string, unknown> {
  const o = formFromEvent(occ)
  const unchanged = f.allDay === o.allDay && f.startDate === o.startDate && f.endDate === o.endDate &&
    (f.allDay || (f.startTime === o.startTime && f.endTime === o.endTime))
  if (unchanged) return {}
  const m = formFromEvent(master)
  if (f.allDay) {
    const delta = wall(f.startDate) - wall(o.startDate)
    const start = o.allDay ? wall(m.startDate) + delta : wall(f.startDate)
    return { all_day: true, start_date: wallText(start, false), end_date: wallText(start + (wall(f.endDate) - wall(f.startDate)), false),
      start_local: null, end_local: null }
  }
  const stamp = (d: string, t: string) => wall(`${d}T${t}`)
  const delta = stamp(f.startDate, f.startTime) - stamp(o.startDate, o.startTime)
  const start = !o.allDay ? stamp(m.startDate, m.startTime) + delta : stamp(f.startDate, f.startTime)
  const end = start + (stamp(f.endDate, f.endTime) - stamp(f.startDate, f.startTime))
  return { all_day: false, start_local: wallText(start, true), end_local: wallText(end, true), start_date: null, end_date: null }
}

/** Hat jemand Felder geändert, die nur für die ganze Serie gelten (Personen, Kalender, Sichtbarkeit, Wiederholung)? */
export function seriesFieldsChanged(f: EventForm, occ: FamilyEvent): boolean {
  const o = formFromEvent(occ)
  return !sameIds(f.personIds, o.personIds) || f.calendarId !== o.calendarId || f.visibility !== o.visibility ||
    buildRule(f.repeat) !== (occ.rrule ?? null)
}

/** Ändert „Ganze Serie“ Zeit oder Wiederholung? Dann löscht das Backend die Ausnahmen (`exceptions_dropped`). */
export function seriesDropsExceptions(f: EventForm, occ: FamilyEvent): boolean {
  const o = formFromEvent(occ)
  const timeChanged = f.allDay !== o.allDay || f.startDate !== o.startDate || f.endDate !== o.endDate ||
    (!f.allDay && (f.startTime !== o.startTime || f.endTime !== o.endTime))
  return timeChanged || buildRule(f.repeat) !== (occ.rrule ?? null)
}

/** Update-Body für die ganze Serie: wie `toUpdateBody`, aber Zeit auf den Stammtermin übertragen. */
export function toSeriesBody(f: EventForm, occ: FamilyEvent, master: FamilyEvent): Record<string, unknown> {
  const body = toUpdateBody(f, occ)
  for (const k of ["all_day", "start_date", "end_date", "start_local", "end_local"]) delete body[k]
  return { ...body, ...seriesTimeBody(f, occ, master) }
}
