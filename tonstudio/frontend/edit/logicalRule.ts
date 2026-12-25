// Regel des Logical-Editors: „wenn … dann …“ als reine Daten. Hier stehen Form, Grenzen und Prüfung, gerechnet wird in
// logicalRun.ts. Gegenstück auf dem Server: rule_model.py. tests/logical_rules.json prüft beide.
import { EVENT_KINDS, isNoteEvent, readField, type EventField, type EventKind, type SongEvent } from "./eventFields"
import { MAX_TICK } from "./limits"

export const MAX_RULES = 200
export const MAX_RULES_BYTES = 524_288
export const MAX_RULE_NAME = 80
export const MAX_GROUPS = 8
/** Je Gruppe */
export const MAX_CONDITIONS = 12
export const MAX_ACTIONS = 8

/** Wie `EVENT_FIELDS`, nur sind Tonhöhe und Reglernummer hier zweierlei: „Ton höchstens C3“ meint nie Regler 7. */
export const RULE_FIELDS = ["pitch", "controller", "value", "length", "p", "r", "s"] as const
export const ACTION_FIELDS = ["tick", ...RULE_FIELDS] as const
export type RuleField = (typeof RULE_FIELDS)[number]
export type ActionField = (typeof ACTION_FIELDS)[number]
export const CHORD_ROLES = ["any", "top", "bottom"] as const
export const EDGES = ["first", "last"] as const
export const MATCHES = ["all", "any"] as const
export type Match = (typeof MATCHES)[number]

type Test =
  | { test: "kind"; kind: EventKind }
  /** `null`: ohne Grenze. Wer das Feld nicht hat, passt nie. */
  | { test: "range"; field: RuleField; min: number | null; max: number | null }
  /** Ton in jeder Oktave, 0 ist C */
  | { test: "tone"; tone: number }
  /** Zählzeit ab 1. `tolerance` in Ticks um den Schlag herum, `null`: irgendwo in dieser Zählzeit */
  | { test: "beat"; beat: number; tolerance: number | null }
  /** Höchstens `tolerance` Ticks neben einem Rasterpunkt, gezählt ab Taktstrich */
  | { test: "grid"; step: number; tolerance: number }
  /** Lage im Block in Prozent, `max` gehört nicht mehr dazu */
  | { test: "block"; min: number; max: number }
  | { test: "chord"; role: (typeof CHORD_ROLES)[number] }
  /** Erstes oder letztes Ereignis seiner Art, Regler je Nummer */
  | { test: "edge"; edge: (typeof EDGES)[number] }
  /**
   * Jedes `n`-te, beginnend beim `offset`-ten. In einer UND-Gruppe zählt nur, was die übrigen Bedingungen der Gruppe erfüllt.
   * Noten zählen zusammen, Regler je Nummer.
   */
  | { test: "every"; n: number; offset: number }
/** `negate`: trifft zu, wenn der Test nicht zutrifft */
export type Condition = Test & { negate?: boolean }
export type TestName = Condition["test"]

export type Action =
  | { do: "delete" }
  | { do: "select" }
  | { do: "set" | "add" | "multiply"; field: ActionField; value: number }
  /** `relative`: kommt zum alten Wert dazu. Derselbe Startwert ergibt immer dasselbe. */
  | { do: "random"; field: ActionField; min: number; max: number; relative: boolean; seed: number }
  /** Vom ersten zum letzten Treffer, nach der Zeit: Gleichzeitiges bekommt denselben Wert. */
  | { do: "ramp"; field: ActionField; start: number; end: number }
  | { do: "quantize"; step: number }
  /** Noten bis zum Anfang des nächsten Treffers */
  | { do: "legato" }
  /** Was danach kommt, gilt den Kopien: So klingt ein Echo leiser als sein Original. */
  | { do: "copy"; ticks: number; pitch: number }
export type ActionName = Action["do"]

export interface Group {
  match: Match
  conditions: Condition[]
}
/** Zwei Ebenen: Bedingungen in Gruppen, Gruppen in der Regel. Ohne Bedingung passt alles. */
export interface RuleBody {
  name: string
  match: Match
  groups: Group[]
  actions: Action[]
}
export interface Rule extends RuleBody {
  id: string
}

/** Feld einer Regel an einem Ereignis, `null`: Es hat dieses Feld nicht. */
export const eventField = (x: SongEvent, field: ActionField): EventField | null =>
  (field === "pitch" ? (isNoteEvent(x) ? "number" : null) : field === "controller" ? (x[1] === "cc" ? "number" : null) : readField(x, field) === null ? null : field)

type Check = (value: unknown) => boolean
const num = (min: number, max: number): Check => (v) => typeof v === "number" && v >= min && v <= max
const whole = (min: number, max: number): Check => (v) => num(min, max)(v) && Number.isInteger(v)
const one = (list: readonly string[]): Check => (v) => typeof v === "string" && list.includes(v)
const orNull = (check: Check): Check => (v) => v === null || check(v)
const flag: Check = (v) => typeof v === "boolean"
const any = num(-MAX_TICK, MAX_TICK)

const TESTS: Record<TestName, Record<string, Check>> = {
  kind: { kind: one(EVENT_KINDS) }, range: { field: one(RULE_FIELDS), min: orNull(any), max: orNull(any) }, tone: { tone: whole(0, 11) },
  beat: { beat: whole(1, 99), tolerance: orNull(whole(0, 960)) }, grid: { step: whole(1, 7680), tolerance: whole(0, 960) }, block: { min: num(0, 100), max: num(0, 100) },
  chord: { role: one(CHORD_ROLES) }, edge: { edge: one(EDGES) }, every: { n: whole(1, 1000), offset: whole(1, 1000) },
}
const value = { field: one(ACTION_FIELDS), value: any }
const ACTIONS: Record<ActionName, Record<string, Check>> = {
  delete: {}, select: {}, set: value, add: value, multiply: value, random: { field: one(ACTION_FIELDS), min: any, max: any, relative: flag, seed: whole(0, 2 ** 31 - 1) },
  ramp: { field: one(ACTION_FIELDS), start: any, end: any }, quantize: { step: whole(1, 7680) }, legato: {}, copy: { ticks: whole(-MAX_TICK, MAX_TICK), pitch: whole(-127, 127) },
}
export const TEST_NAMES = Object.keys(TESTS) as TestName[]
export const ACTION_NAMES = Object.keys(ACTIONS) as ActionName[]

type Bag = Record<string, unknown>
const isBag = (x: unknown): x is Bag => typeof x === "object" && x !== null && !Array.isArray(x)
/** Genau diese Felder, jedes in seinen Grenzen */
const fits = (x: Bag, shape: Record<string, Check>, others: readonly string[]) =>
  Object.keys(x).every((k) => k in shape || others.includes(k)) && Object.entries(shape).every(([k, check]) => check(x[k]))
const list = (x: unknown, min: number, max: number, check: Check): boolean => Array.isArray(x) && x.length >= min && x.length <= max && x.every(check)

const isCondition: Check = (x) => isBag(x) && one(TEST_NAMES)(x.test) && fits(x, TESTS[x.test as TestName], ["test", "negate"]) && (x.negate === undefined || flag(x.negate))
const isAction: Check = (x) => isBag(x) && one(ACTION_NAMES)(x.do) && fits(x, ACTIONS[x.do as ActionName], ["do"])
const BODY: Record<string, Check> = {
  name: (v) => typeof v === "string" && v.trim() !== "" && [...v].length <= MAX_RULE_NAME, match: one(MATCHES),
  groups: (v) => list(v, 0, MAX_GROUPS, (g) => isBag(g) && fits(g, { match: one(MATCHES), conditions: (c) => list(c, 0, MAX_CONDITIONS, isCondition) }, [])),
  actions: (v) => list(v, 1, MAX_ACTIONS, isAction),
}
/** Prüft fremde Daten, dieselben Regeln wie auf dem Server */
export const isRule = (x: unknown): x is Rule => isBag(x) && fits(x, { ...BODY, id: (v) => typeof v === "string" && /^[a-f0-9]{32}$/.test(v) }, [])
export const isRuleBody = (x: unknown): x is RuleBody => isBag(x) && fits(x, BODY, [])
