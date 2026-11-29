import { useCallback, useEffect, useState } from "react"
import { errorCode, familieApi } from "./api"
import { addDays, dayChanged, effectiveView, familyNow, iso, parseDay, rangeFor } from "./dates"
import type { CalendarInfo, FamilyEvent, Me, Person, ViewMode } from "./types"

export type Problem = "none" | "failed" | "vault" | "notLinked"

/** Fehler der Schnittstelle in eine Art Problem umsetzen (Tresor gesperrt, nicht verknüpft, sonst Fehler). */
export function problemOf(e: unknown): Problem {
  const code = errorCode(e)
  if (code === "vault_locked") return "vault"
  if (code === "nicht_verknuepft") return "notLinked"
  return "failed"
}

/** Breite des Fensters; unter 640 px zeigt der Kalender statt des Monatsrasters die Liste. */
export function useWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 1280 : window.innerWidth))
  useEffect(() => {
    const on = () => setWidth(window.innerWidth)
    window.addEventListener("resize", on)
    return () => window.removeEventListener("resize", on)
  }, [])
  return width
}

interface Base { me: Me | null; persons: Person[]; calendars: CalendarInfo[]; problem: Problem; loading: boolean }

/** Grunddaten: wer bin ich, Personen, Kalender. */
export function useBase(): Base & { reload: () => void } {
  const [state, setState] = useState<Base>({ me: null, persons: [], calendars: [], problem: "none", loading: true })
  const reload = useCallback(() => {
    Promise.all([familieApi.me(), familieApi.persons(), familieApi.calendars()])
      .then(([me, persons, calendars]) => setState({ me, persons, calendars, problem: "none", loading: false }))
      .catch((e) => setState((s) => ({ ...s, problem: problemOf(e), loading: false })))
  }, [])
  useEffect(reload, [reload])
  return { ...state, reload }
}

/** Termine des sichtbaren Zeitraums. `reload` lädt neu (nach Speichern oder Entsperren des Tresors). */
export function useEvents(mode: ViewMode, anchor: Date, width: number, enabled: boolean) {
  const view = effectiveView(mode, width)
  const range = rangeFor(view, anchor)
  const [events, setEvents] = useState<FamilyEvent[]>([])
  const [truncated, setTruncated] = useState(false)
  const [problem, setProblem] = useState<Problem>("none")
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let live = true
    familieApi.events(range.von, range.bis)
      .then((r) => { if (live) { setEvents(r.events); setTruncated(r.truncated); setProblem("none") } })
      .catch((e) => { if (live) setProblem(problemOf(e)) })
    return () => { live = false }
  }, [range.von, range.bis, enabled, tick])
  return { events, truncated, problem, view, from: parseDay(range.von), to: parseDay(range.bis), reload: () => setTick((n) => n + 1) }
}

/** Termine von heute und morgen für die Kachel „Heute“. Eigener kleiner Abruf, weil der sichtbare Zeitraum den heutigen Tag nicht immer enthält. */
export function useTodayEvents(todayKey: string, enabled: boolean, tick: number): FamilyEvent[] {
  const [events, setEvents] = useState<FamilyEvent[]>([])
  useEffect(() => {
    if (!enabled) return
    let live = true
    familieApi.events(todayKey, iso(addDays(parseDay(todayKey), 2)))
      .then((r) => { if (live) setEvents(r.events) })
      .catch(() => { if (live) setEvents([]) })      // die Kachel ist eine Zugabe: Fehler zeigt der Kalender selbst
    return () => { live = false }
  }, [todayKey, enabled, tick])
  return events
}

/** Länge des Takts, mit dem die Seite prüft, ob ein neuer Tag begonnen hat. */
export const DAY_CHECK_MS = 60_000

/**
 * „Heute“ als `JJJJ-MM-TT` in der Zeitzone der Familie. Prüft jede Minute (und beim Zurückkehren in den Tab, falls der Rechner schlief),
 * damit die Seite nach Mitternacht den neuen Tag zeigt, auch wenn sie offen bleibt (Wand-Modus).
 */
export function useTodayKey(timeZone: string | undefined): string {
  const [key, setKey] = useState(() => iso(familyNow(timeZone)))
  useEffect(() => {
    const check = () => setKey((k) => (dayChanged(k, timeZone) ? iso(familyNow(timeZone)) : k))
    check()                                   // auch gleich: die Zeitzone kommt erst nach dem Laden
    const timer = setInterval(check, DAY_CHECK_MS)
    const onVisible = () => { if (document.visibilityState === "visible") check() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible) }
  }, [timeZone])
  return key
}
