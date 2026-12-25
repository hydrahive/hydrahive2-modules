// Welche Felder eine Bedingung oder Handlung hat, und wie ihre Werte als Text aussehen. Reine Funktionen. Die Grenzen stehen
// nur in logicalRule.ts: Ein Wert gilt, wenn die Regel damit gültig bleibt.
import { EVENT_KINDS } from "../../edit/eventFields"
import { ACTION_FIELDS, CHORD_ROLES, EDGES, isRuleBody, RULE_FIELDS, type Action, type ActionName, type Condition, type TestName } from "../../edit/logicalRule"
import { rowName } from "../beat/drumNames"
import { parsePitch, type ListLook } from "../list/listText"

/** `value`: Wert des gewählten Felds, `amount`: Unterschied dazu, `number`: gewöhnliche Zahl. `empty`: darf leer sein */
export interface Slot {
  name: string
  as: "pick" | "tone" | "step" | "flag" | "value" | "amount" | "number"
  options?: readonly string[]
  empty?: boolean
}
const number = (name: string, empty = false): Slot => ({ name, as: "number", empty })
const value = (name: string, empty = false): Slot => ({ name, as: "value", empty })
const pick = (name: string, options: readonly string[]): Slot => ({ name, as: "pick", options })
const step: Slot = { name: "step", as: "step" }, field = pick("field", ACTION_FIELDS)

export const TEST_FORM: Record<TestName, readonly Slot[]> = {
  kind: [pick("kind", EVENT_KINDS)], range: [pick("field", RULE_FIELDS), value("min", true), value("max", true)], tone: [{ name: "tone", as: "tone" }],
  beat: [number("beat"), number("tolerance", true)], grid: [step, number("tolerance")], block: [number("min"), number("max")],
  chord: [pick("role", CHORD_ROLES)], edge: [pick("edge", EDGES)], every: [number("n"), number("offset")],
}
export const ACTION_FORM: Record<ActionName, readonly Slot[]> = {
  delete: [], select: [], set: [field, value("value")], add: [field, { name: "value", as: "amount" }], multiply: [field, number("value")],
  random: [field, value("min"), value("max"), { name: "relative", as: "flag" }, number("seed")], ramp: [field, value("start"), value("end")], quantize: [step], legato: [],
  copy: [number("ticks"), number("pitch")],
}
export const NEW_TEST: Record<TestName, Condition> = {
  kind: { test: "kind", kind: "note" }, range: { test: "range", field: "value", min: null, max: 64 }, tone: { test: "tone", tone: 0 }, beat: { test: "beat", beat: 1, tolerance: 30 },
  grid: { test: "grid", step: 120, tolerance: 0 }, block: { test: "block", min: 0, max: 50 }, chord: { test: "chord", role: "top" }, edge: { test: "edge", edge: "first" }, every: { test: "every", n: 2, offset: 2 },
}
export const NEW_ACTION: Record<ActionName, Action> = {
  delete: { do: "delete" }, select: { do: "select" }, set: { do: "set", field: "value", value: 100 }, add: { do: "add", field: "value", value: 10 }, multiply: { do: "multiply", field: "value", value: 1.2 },
  random: { do: "random", field: "value", min: -8, max: 8, relative: true, seed: 1 }, ramp: { do: "ramp", field: "value", start: 40, end: 110 }, quantize: { do: "quantize", step: 120 }, legato: { do: "legato" },
  copy: { do: "copy", ticks: 240, pitch: 0 },
}

export type Row = Condition | Action
export const isTest = (row: Row): row is Condition => "test" in row
export const slotsOf = (row: Row): readonly Slot[] => (isTest(row) ? TEST_FORM[row.test] : ACTION_FORM[row.do])
export const readSlot = (row: Row, name: string): unknown => (row as unknown as Record<string, unknown>)[name]
/** Dieselbe Zeile mit einem anderen Wert, `null`: Der Wert geht dort nicht. */
export function writeSlot<T extends Row>(row: T, name: string, to: unknown): T | null {
  const next = { ...row, [name]: to } as T
  const body = { name: "x", match: "all", groups: isTest(next) ? [{ match: "all", conditions: [next] }] : [], actions: isTest(next) ? [{ do: "select" }] : [next] }
  return isRuleBody(body) ? next : null
}

/** Steht dort ein Ton, ein Anteil in Prozent oder eine Zahl? Ein Zufall, der dazukommt, ist ein Abstand und kein Ton. */
function unitOf(row: Row, slot: Slot): "pitch" | "percent" | "number" {
  const of = readSlot(row, "field")
  if (slot.as !== "value" && slot.as !== "amount") return "number"
  return of === "p" ? "percent" : of === "pitch" && slot.as === "value" && readSlot(row, "relative") !== true ? "pitch" : "number"
}

export function slotText(row: Row, slot: Slot, look: ListLook): string {
  const now = readSlot(row, slot.name), unit = unitOf(row, slot)
  if (typeof now !== "number") return ""
  if (unit === "pitch" && Number.isInteger(now) && now >= 0 && now <= 127) return rowName(now, look.drums, look.language)
  return (unit === "percent" ? now * 100 : now).toLocaleString(look.language, { maximumFractionDigits: 4, useGrouping: false })
}

/** `undefined`: nicht zu verstehen */
export function parseSlot(row: Row, slot: Slot, text: string, look: ListLook): number | null | undefined {
  const clean = text.replace("%", "").replace("−", "-").trim(), unit = unitOf(row, slot)
  if (clean === "") return slot.empty ? null : undefined
  if (unit === "pitch") return parsePitch(clean, look.drums, look.language) ?? undefined
  if (!/^[+-]?\d{1,10}(?:[.,]\d{1,6})?$/.test(clean)) return undefined
  const given = Number(clean.replace(",", "."))
  return unit === "percent" ? given / 100 : given
}
