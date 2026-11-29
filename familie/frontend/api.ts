import { api } from "@/shared/api-client"
import type { CalendarInfo, EventBody, EventsResponse, FamilyEvent, Me, Person, RefreshResult } from "./types"

const BASE = "/modules/familie"

const query = (values: Record<string, string | number | undefined>) => {
  const params = new URLSearchParams()
  Object.entries(values).forEach(([k, v]) => { if (v !== undefined && v !== "") params.set(k, String(v)) })
  return `?${params.toString()}`
}

const occ = (id: number, key: string) => `${BASE}/events/${id}/occurrences/${encodeURIComponent(key)}`

export const familieApi = {
  me: () => api.get<Me>(`${BASE}/me`),
  persons: () => api.get<Person[]>(`${BASE}/persons`),
  createPerson: (body: { name: string; color: string; user_id?: string | null }) =>
    api.post<Person>(`${BASE}/persons`, body),
  updatePerson: (id: number, body: { name?: string; color?: string; user_id?: string | null; unlink?: boolean }) =>
    api.put<Person>(`${BASE}/persons/${id}`, body),
  deletePerson: (id: number) => api.delete<void>(`${BASE}/persons/${id}`),

  calendars: () => api.get<CalendarInfo[]>(`${BASE}/calendars`),
  createCalendar: (body: { name: string; color: string; kind?: "local" | "subscription"; url?: string }) =>
    api.post<CalendarInfo>(`${BASE}/calendars`, body),
  updateCalendar: (id: number, body: { name?: string; color?: string; sichtbar?: boolean; url?: string }) =>
    api.put<CalendarInfo>(`${BASE}/calendars/${id}`, body),
  /** Abo jetzt abholen (nur Admins). Fehler beim Abholen kommen als `ok: false, error: <Code>`, nicht als HTTP-Fehler. */
  refreshCalendar: (id: number) => api.post<RefreshResult>(`${BASE}/calendars/${id}/refresh`, {}),
  deleteCalendar: (id: number) => api.delete<void>(`${BASE}/calendars/${id}`),

  events: (von: string, bis: string, filter: { calendar_id?: number; person_id?: number } = {}) =>
    api.get<EventsResponse>(`${BASE}/events${query({ von, bis, ...filter })}`),
  event: (id: number) => api.get<FamilyEvent>(`${BASE}/events/${id}`),
  createEvent: (body: EventBody) => api.post<FamilyEvent>(`${BASE}/events`, body),
  updateEvent: (id: number, body: Partial<EventBody> & { clear_color?: boolean; clear_rrule?: boolean }) =>
    api.put<FamilyEvent & { exceptions_dropped?: number }>(`${BASE}/events/${id}`, body),
  deleteEvent: (id: number) => api.delete<void>(`${BASE}/events/${id}`),
  moveOccurrence: (id: number, key: string, body: Record<string, string | null>) =>
    api.put<unknown>(occ(id, key), body),
  cancelOccurrence: (id: number, key: string) => api.post<unknown>(`${occ(id, key)}/cancel`, {}),
  restoreOccurrence: (id: number, key: string) => api.delete<void>(occ(id, key)),
}

/** Fehlertext für die Oberfläche (der api-client liefert schon eine lesbare Meldung). */
export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function errorCode(e: unknown): string | undefined {
  return (e as { code?: string } | null)?.code
}
