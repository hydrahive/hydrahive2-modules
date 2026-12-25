// Eigene Regeln des Projekts, wie sie auf dem Server liegen. Gespeichert werden immer alle zusammen: Hat sie inzwischen jemand
// anders geändert, lehnt der Server ab, und hier stehen danach die neuen.
import { create } from "zustand"
import { tonstudioApi } from "../../api"
import { MAX_RULES_BYTES, isRule, type Rule, type RuleBody } from "../../edit/logicalRule"

interface RulesState {
  projectId: string
  version: number
  rules: readonly Rule[]
  /** `loading` auch beim Speichern, `failed`: Es gibt keinen Stand, auf den sich speichern ließe. */
  status: "loading" | "ready" | "failed"
  error: string | null
}
const EMPTY: RulesState = { projectId: "", version: 0, rules: [], status: "loading", error: null }
export const useRules = create<RulesState>()(() => EMPTY)

/** Fehler ohne eigenen Text: Der Server hat etwas geschickt, das keine Regeln sind. */
export const BROKEN_RULES = "broken"

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
/** Antworten für ein Projekt, das nicht mehr offen ist, zählen nicht. */
const put = (projectId: string, change: Partial<RulesState>) => { if (useRules.getState().projectId === projectId) useRules.setState(change) }

async function fetchRules(projectId: string): Promise<Partial<RulesState>> {
  const { version, rules } = await tonstudioApi.getRules(projectId)
  if (!rules.every(isRule)) throw new Error(BROKEN_RULES)
  return { version, rules, status: "ready" }
}

export async function loadRules(projectId: string): Promise<void> {
  useRules.setState((s) => (s.projectId === projectId ? { status: "loading", error: null } : { ...EMPTY, projectId }))
  try { put(projectId, { ...await fetchRules(projectId), error: null }) } catch (e) { put(projectId, { status: "failed", error: textOf(e) }) }
}

/** `false`: nicht gespeichert, der Grund steht in `error`. */
async function store(change: (rules: readonly Rule[]) => Rule[]): Promise<boolean> {
  const { projectId, version, rules, status } = useRules.getState()
  if (status !== "ready") return false
  useRules.setState({ status: "loading", error: null })
  try {
    put(projectId, { ...await tonstudioApi.putRules(projectId, version, change(rules)), status: "ready" })
    return true
  } catch (e) {
    const conflict = (e as { status?: number }).status === 409
    let fresh: Partial<RulesState> = { status: "ready" }
    if (conflict) try { fresh = await fetchRules(projectId) } catch { fresh = { status: "failed" } }
    put(projectId, { ...fresh, error: textOf(e) })
    return false
  }
}

/** 32 Hex-Zeichen. `randomUUID` gibt es nur über https. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("")

/** Zwei gleiche Namen könnte in der Auswahl niemand unterscheiden: Der zweite bekommt eine Nummer. */
export function freeName(name: string, rules: readonly Rule[], own?: string): string {
  const taken = new Set(rules.filter((r) => r.id !== own).map((r) => r.name)), clean = name.trim()
  if (!taken.has(clean)) return clean
  const base = [...clean].slice(0, 75).join("")
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/** Speichert als neue Regel oder überschreibt `id`. Liefert, was jetzt gespeichert ist. */
export async function saveRule(body: RuleBody, id: string = newId()): Promise<Rule | null> {
  let saved: Rule | null = null
  const ok = await store((rules) => {
    const rule: Rule = saved = { ...body, id, name: freeName(body.name, rules, id) }
    return rules.some((r) => r.id === id) ? rules.map((r) => (r.id === id ? rule : r)) : [...rules, rule]
  })
  return ok ? saved : null
}
export const deleteRule = (id: string): Promise<boolean> => store((rules) => rules.filter((r) => r.id !== id))

/** Passt die Regel noch dazu? Sonst lehnte der Server die ganze Liste ab. */
export const fitsIn = (rules: readonly Rule[], body: RuleBody): boolean =>
  new TextEncoder().encode(JSON.stringify({ expected_version: 1e9, rules: [...rules, { ...body, id: "0".repeat(32) }] })).length <= MAX_RULES_BYTES
