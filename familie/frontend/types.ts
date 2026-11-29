export type Visibility = "all" | "participants" | "private"

export interface Me {
  linked: boolean
  hinweis: string | null
  person: { id: number; name: string; color: string; username?: string | null } | null
  is_admin: boolean
  /** IANA-Zeitzone der Familie; danach richten sich „heute“ und die Jetzt-Linie. */
  timezone?: string
}

export interface Person {
  id: number
  name: string
  color: string
  sort: number
  user_id: string | null
  username: string | null
  linked: boolean
}

export interface CalendarInfo {
  id: number
  name: string
  color: string
  sichtbar: boolean
  kind: "local" | "subscription"
  url: string | null
  last_fetch: string | null
  last_error: string | null
}

/** Antwort von „Jetzt abholen“. */
export interface RefreshResult {
  ok: boolean
  error: string | null
  neu?: number
  aktualisiert?: number
  entfernt?: number
  fehler_anzahl?: number
}

/** Antwort von „Datei importieren“. */
export interface ImportResult {
  neu: number
  aktualisiert: number
  uebersprungen: number
  /** Die ersten unlesbaren Termine als „Termin N: <Code>“ (Server: ics_parse.py, höchstens 50). */
  fehler: string[]
  fehler_anzahl: number
  warnungen: string[]
  /** Re-Import einer eigenen Serie: verworfene verschobene oder abgesagte Einzeltermine (Server, ältere Antworten ohne). */
  exceptions_dropped?: number
}

export interface EventPerson {
  id: number
  name: string
  color: string
}

/** Ein Termin oder ein Vorkommen einer Serie, wie ihn `GET /events` liefert. */
export interface FamilyEvent {
  id: number
  uid: string
  calendar_id: number
  title: string
  location: string
  note: string
  color: string | null
  display_color: string
  visibility: Visibility
  mine: boolean
  persons: EventPerson[]
  rrule: string | null
  recurring: boolean
  occurrence_key: string | null
  moved: boolean
  all_day: boolean
  start_date?: string
  end_date?: string
  start_utc?: string
  end_utc?: string
  start_local?: string
  end_local?: string
  tzid?: string
}

export interface EventsResponse {
  von: string
  bis: string
  events: FamilyEvent[]
  truncated: boolean
}

export interface EventBody {
  calendar_id: number
  title: string
  all_day: boolean
  start_date?: string | null
  end_date?: string | null
  start_local?: string | null
  end_local?: string | null
  location: string
  note: string
  color: string | null
  visibility: Visibility
  person_ids: number[]
  rrule: string | null
}

export type ViewMode = "month" | "week" | "day" | "list"
