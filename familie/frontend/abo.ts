/** Abo-Kalender: Fehlercodes des Servers in Texte der Oberfläche übersetzen und Zeitstempel anzeigen.
 *  Die Adresse eines Abos wird nie angezeigt, nur der Rechnername (Googles „geheime Adresse“ ist ein Geheimnis). */

/** Codes, die `last_error` und die Antwort von „Jetzt abholen“ tragen (Server: backend/abo.py, ics_parse.py). */
export const FETCH_ERRORS = [
  "url_blocked", "ics_invalid", "ics_nesting", "ics_too_many_events", "ics_too_large", "too_large", "parse_timeout", "timeout",
  "network_error", "redirect_not_https", "redirect_invalid", "too_many_redirects", "internal_error", "already_running", "empty_source",
] as const

/** Codes beim Anlegen/Ändern eines Abos und beim Hochladen einer Datei (HTTP-Fehler mit `detail.code`). */
export const REQUEST_ERRORS = [
  "url_not_https", "url_blocked", "url_invalid", "url_not_allowed", "admin_only", "subscription_read_only",
  "ics_too_large", "ics_invalid", "ics_nesting", "ics_too_many_events", "parse_timeout", "length_required", "file_missing",
  "calendar_not_found", "calendar_not_subscription", "nicht_verknuepft", "calendar_has_foreign_events", "user_not_found", "person_not_found",
] as const

type Translate = (key: string, options?: Record<string, unknown>) => string

/** `last_error` → Text. `http_404` und `partial_errors:3` tragen eine Zahl; Unbekanntes wird allgemein beschrieben. */
export function fetchErrorText(code: string, t: Translate): string {
  const http = /^http_(\d{3})$/.exec(code)
  if (http) return t("abo.err.http", { status: http[1] })
  const partial = /^partial_errors:(\d+)$/.exec(code)
  if (partial) return t("abo.err.partial", { n: Number(partial[1]) })
  return (FETCH_ERRORS as readonly string[]).includes(code) ? t(`abo.err.${code}`) : t("abo.err.unknown")
}

/** Fehlercode einer Anfrage → Text, sonst `null` (dann gilt die Meldung des api-clients). */
export function requestErrorText(code: string | undefined, t: Translate): string | null {
  return code && (REQUEST_ERRORS as readonly string[]).includes(code) ? t(`abo.req.${code}`) : null
}

/** Nur der Rechnername einer Adresse, nie Pfad oder Schlüssel. */
export function hostOf(url: string | null): string {
  if (!url) return ""
  try { return new URL(url).hostname } catch { return "" }
}

/** „Stand“ eines Abos: Datum und Uhrzeit des letzten erfolgreichen Abrufs in der Zeitzone der Familie. */
export function fetchStamp(value: string | null, lang: string, timeZone?: string): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const locale = lang.startsWith("de") ? "de-DE" : "en-GB"
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(date)
  } catch {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date)
  }
}

/** Nur lokale Kalender nehmen Termine an; Abos sind nur lesend. */
export const isSubscription = (c: { kind: string }) => c.kind === "subscription"

/** Gibt es einen eigenen (lokalen) Kalender? Nur dort lassen sich Termine anlegen. */
export const hasLocalCalendar = (calendars: { kind: string }[]) => calendars.some((c) => !isSubscription(c))
