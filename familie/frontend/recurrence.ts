/**
 * Wiederholung im Termin-Dialog: verständliche Auswahl <-> RRULE.
 * Erlaubt ist nur die Untermenge des Backends (`backend/recurrence.py`): FREQ DAILY/WEEKLY/MONTHLY/YEARLY,
 * INTERVAL, BYDAY (nur wöchentlich), BYMONTHDAY=-1 (nur monatlich), UNTIL oder COUNT.
 */
export type Freq = "none" | "daily" | "weekly" | "monthly" | "yearly"
export type EndKind = "never" | "until" | "count"

/** Wochentage wie in der RRULE, Montag zuerst. */
export const DAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const
export type DayCode = (typeof DAY_CODES)[number]

export interface RepeatChoice {
  freq: Freq
  interval: number
  days: DayCode[]
  /** Monatlich: am letzten Tag des Monats statt am gleichen Tag. */
  lastDay: boolean
  end: EndKind
  until: string   // JJJJ-MM-TT
  count: number
}

export const NO_REPEAT: RepeatChoice = {
  freq: "none", interval: 1, days: [], lastDay: false, end: "never", until: "", count: 10,
}

const FREQ_RULE: Record<Exclude<Freq, "none">, string> = {
  daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY", yearly: "YEARLY",
}

/** Auswahl → RRULE-Text (ohne `RRULE:`); `null` bei „nie“. */
export function buildRule(c: RepeatChoice): string | null {
  if (c.freq === "none") return null
  const parts = [`FREQ=${FREQ_RULE[c.freq]}`]
  const interval = Math.min(99, Math.max(1, Math.round(c.interval) || 1))
  if (interval !== 1) parts.push(`INTERVAL=${interval}`)
  if (c.freq === "weekly" && c.days.length > 0) {
    const sorted = DAY_CODES.filter((d) => c.days.includes(d))
    parts.push(`BYDAY=${sorted.join(",")}`)
  }
  if (c.freq === "monthly" && c.lastDay) parts.push("BYMONTHDAY=-1")
  if (c.end === "until" && /^\d{4}-\d{2}-\d{2}$/.test(c.until)) parts.push(`UNTIL=${c.until.replaceAll("-", "")}`)
  if (c.end === "count") parts.push(`COUNT=${Math.min(1000, Math.max(1, Math.round(c.count) || 1))}`)
  return parts.join(";")
}

/** RRULE-Text → Auswahl. Unbekanntes fällt auf „nie“ zurück (der Dialog zeigt dann keine falsche Wiederholung). */
export function parseRule(rule: string | null | undefined): RepeatChoice {
  if (!rule) return { ...NO_REPEAT }
  const items = new Map<string, string>()
  for (const part of rule.replace(/^RRULE:/i, "").split(";")) {
    const [k, v] = part.split("=")
    if (k && v) items.set(k.trim().toUpperCase(), v.trim().toUpperCase())
  }
  const freq = ({ DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" } as const)[
    items.get("FREQ") as "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"
  ]
  if (!freq) return { ...NO_REPEAT }
  const choice: RepeatChoice = { ...NO_REPEAT, freq, interval: Number(items.get("INTERVAL")) || 1 }
  const days = (items.get("BYDAY") ?? "").split(",").filter((d): d is DayCode => (DAY_CODES as readonly string[]).includes(d))
  choice.days = freq === "weekly" ? days : []
  choice.lastDay = freq === "monthly" && items.get("BYMONTHDAY") === "-1"
  const until = items.get("UNTIL") ?? ""
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(until)
  if (m) { choice.end = "until"; choice.until = `${m[1]}-${m[2]}-${m[3]}` }
  else if (items.get("COUNT")) { choice.end = "count"; choice.count = Number(items.get("COUNT")) || 10 }
  return choice
}

/** Wochentag-Kürzel eines Datums (`JJJJ-MM-TT`), damit „wöchentlich“ ohne Auswahl den Tag des Termins nimmt. */
export function dayCodeOf(day: string): DayCode {
  const [y, m, d] = day.split("-").map(Number)
  return DAY_CODES[(new Date(y, m - 1, d).getDay() + 6) % 7]
}
