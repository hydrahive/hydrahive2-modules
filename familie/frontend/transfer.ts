/** Kalender als .ics herunterladen und .ics-Dateien einlesen.
 *
 *  Export: Der Kern-`api-client` kann kein Blob, deshalb ein eigener `fetch` mit denselben Kopfzeilen (Anmeldung, Tresor-Token,
 *  Verlängerung des Tresor-Tokens, 423 → Entsperr-Dialog). Das Token steht NUR in Kopfzeilen, nie in der Adresse: kein
 *  `<a href="…export.ics?token=…">`, nichts davon landet im Verlauf, in Protokollen oder im Referer (Security-Review).
 *  Gespeichert wird über eine Blob-Adresse des Browsers, die nur lokal gilt.
 *
 *  Import: `api.postForm` des Kerns (multipart, Feld `file`).
 */
import { useAuthStore } from "@/features/auth/useAuthStore"
import { buildErrorMessage, api } from "@/shared/api-client"
import { useVaultStore, VAULT_401_CODES } from "@/features/vault/vaultStore"
import type { ImportResult } from "./types"

const BASE = "/api/modules/familie"
export const MAX_ICS_BYTES = 5 * 1024 * 1024

type Fail = Error & { status?: number; code?: string }

function failure(message: string, status: number, code?: string): Fail {
  const err: Fail = new Error(message)
  err.status = status
  err.code = code
  return err
}

/** Adresse des Exports. Nur die Kalender-Nummer, kein Token. */
export function exportPath(calendarId: number | null): string {
  return calendarId === null ? `${BASE}/export.ics` : `${BASE}/export.ics?calendar_id=${encodeURIComponent(String(calendarId))}`
}

/** Dateiname aus dem Kalendernamen: nur Buchstaben, Ziffern, Bindestrich; sonst „familie“. */
export function exportFileName(calendarName: string | null): string {
  const clean = (calendarName ?? "").normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)
  return `${clean || "familie"}.ics`
}

/** Holt die .ics-Datei mit den normalen Kopfzeilen. Wirft bei Fehlern wie der api-client (mit `code`, `status`). */
export async function fetchIcs(calendarId: number | null): Promise<Blob> {
  const token = useAuthStore.getState().token
  const vault = useVaultStore.getState().token
  const res = await fetch(exportPath(calendarId), {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(vault ? { "X-HH-Vault": vault } : {}) },
    cache: "no-store",
    referrerPolicy: "no-referrer",
  })
  const refreshed = res.headers.get("X-HH-Vault-Refresh")
  if (refreshed) useVaultStore.getState().setToken(refreshed)
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { detail?: { code?: string; params?: Record<string, unknown> } | string }
    const detail = typeof body.detail === "object" && body.detail !== null ? body.detail : undefined
    if (res.status === 401 && !VAULT_401_CODES.has(detail?.code ?? "")) useAuthStore.getState().logout()
    if (res.status === 423 && detail?.code === "vault_locked") {
      useVaultStore.getState().setToken(null)
      useVaultStore.getState().requestUnlock(detail.params?.pin_set !== false)
    }
    throw failure(buildErrorMessage(body, res.status), res.status, detail?.code)
  }
  return res.blob()
}

/** Blob als Datei speichern (Blob-Adresse nur lokal im Browser). */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  a.rel = "noopener"
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export async function downloadCalendar(calendarId: number | null, calendarName: string | null): Promise<void> {
  saveBlob(await fetchIcs(calendarId), exportFileName(calendarName))
}

/** Datei prüfen und hochladen. Zu große Dateien gehen gar nicht erst raus. */
export async function importCalendarFile(calendarId: number, file: File): Promise<ImportResult> {
  if (file.size > MAX_ICS_BYTES) throw failure("ics_too_large", 413, "ics_too_large")
  const form = new FormData()
  form.append("file", file)
  return api.postForm<ImportResult>(`/modules/familie/calendars/${calendarId}/import`, form)
}

/** Warnungen des Servers (`warnungen`) in Klartext; Unbekanntes wird nicht roh angezeigt. */
export const IMPORT_WARNINGS = [
  "tz_unknown", "rrule_unsupported", "rrule_count_capped", "rdate_ignored", "utc_series", "fields_truncated", "end_before_start",
  "exception_without_series",
] as const

type Translate = (key: string, options?: Record<string, unknown>) => string

/** Gründe, die der Server für einen unlesbaren Termin nennt (backend/ics_parse.py `_Skip`), sonst „ungueltig“. */
export const IMPORT_ERROR_REASONS = ["datum_ausser_bereich", "datum_ungueltig", "exdate_zu_viele", "dtstart_fehlt", "uid_fehlt", "ungueltig"] as const

/** So viele unlesbare Termine nennt die Meldung beim Namen; mehr wäre eine Wand aus Text. */
export const SHOWN_IMPORT_ERRORS = 3

/** „Termin 4: datum_ungueltig“ → „Termin 4: Datum ungültig“; Unbekanntes wird nie roh gezeigt, sondern allgemein beschrieben. */
export function importErrorText(line: string, t: Translate): string | null {
  const m = /^Termin (\d{1,6}): ([a-z_]{1,40})$/.exec(line)
  if (!m) return null
  const reason = (IMPORT_ERROR_REASONS as readonly string[]).includes(m[2]) ? m[2] : "ungueltig"
  return t("transfer.errLine", { n: Number(m[1]), reason: t(`transfer.errReason.${reason}`) })
}

/** Ergebnis eines Imports als Meldung: Zahlen, dann Teilfehler, dann Warnungen. */
export function importMessage(r: ImportResult, t: Translate): string {
  // `uebersprungen` enthält die unlesbaren schon (Server); hier getrennt zeigen, sonst klingt es nach doppelt so vielen.
  const skipped = Math.max(0, r.uebersprungen - r.fehler_anzahl)
  const parts = [t("transfer.done", { neu: r.neu, aktualisiert: r.aktualisiert, uebersprungen: skipped })]
  if (r.fehler_anzahl > 0) {
    parts.push(t("transfer.unreadable", { n: r.fehler_anzahl }))
    const lines = (r.fehler ?? []).map((l) => importErrorText(l, t)).filter((x): x is string => x !== null).slice(0, SHOWN_IMPORT_ERRORS)
    if (lines.length > 0) parts.push(`${t("transfer.errExamples")} ${lines.join("; ")}${r.fehler_anzahl > lines.length ? " …" : ""}`)
  }
  if ((r.exceptions_dropped ?? 0) > 0) parts.push(t("transfer.exceptionsDropped", { n: r.exceptions_dropped }))
  const known = r.warnungen.filter((w): w is (typeof IMPORT_WARNINGS)[number] => (IMPORT_WARNINGS as readonly string[]).includes(w))
  for (const w of known) parts.push(t(`transfer.warn.${w}`))
  if (r.warnungen.length > known.length) parts.push(t("transfer.warn.other"))
  return parts.join(" ")
}
