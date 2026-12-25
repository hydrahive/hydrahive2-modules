// Lautstärke einer Stimme. In der Datei stehen Zeichen und Noten nicht in der Reihenfolge, in der sie klingen: Nach `backup` folgt die linke
// Hand auf Zeichen, die erst später gelten. Darum wird je Takt gesammelt und am Ende nach der Zeit verteilt. Reine Funktionen.

export const DEFAULT_VELOCITY = 90
/** Anschlag zu Zeichen, die gelten, bis ein neues kommt */
const LASTING: ReadonlyMap<string, number> = new Map([["pppp", 10], ["ppp", 20], ["pp", 33], ["p", 49], ["mp", 64], ["mf", 80], ["f", 96], ["ff", 112], ["fff", 122], ["ffff", 127]])
/** Akzente: nur für den Anschlag an dieser Stelle. `then`: So geht es danach weiter, `null`: wie vorher */
const ACCENTS: ReadonlyMap<string, { hit: number; then: number | null }> = new Map([
  ["fp", { hit: 96, then: 49 }], ["sfp", { hit: 112, then: 49 }], ["sf", { hit: 112, then: null }], ["sfz", { hit: 112, then: null }], ["fz", { hit: 112, then: null }],
  ["rf", { hit: 104, then: null }], ["rfz", { hit: 104, then: null }], ["sffz", { hit: 120, then: null }],
])

export interface LoudMark {
  /** Ticks ab Taktanfang */
  at: number
  staff: string
  value: number
  accent: boolean
}

/** Zeichen an einer Stelle. `exact`: genaue Angabe des Notenprogramms, sie geht vor. `null`: Das Zeichen kennen wir nicht. */
export function loudMarks(name: string, at: number, staff: string, exact: number | null): LoudMark[] | null {
  const lasting = LASTING.get(name), accent = ACCENTS.get(name)
  if (lasting !== undefined) return [{ at, staff, value: exact ?? lasting, accent: false }]
  if (!accent) return null
  return [{ at, staff, value: exact ?? accent.hit, accent: true }, ...(accent.then === null ? [] : [{ at, staff, value: accent.then, accent: false }])]
}

/** Spielraum in Ticks fürs Runden */
const NEAR = 0.5

/** Die späteste Angabe zählt, bei gleicher Stelle die des eigenen Systems: Ein `p` zwischen den Systemen eines Klaviers gilt für beide Hände. */
function latest(marks: readonly LoudMark[], staff: string): LoudMark | undefined {
  let best: LoudMark | undefined
  for (const m of marks) if (!best || m.at > best.at + NEAR || (m.at > best.at - NEAR && (m.staff === staff || best.staff !== staff))) best = m
  return best
}

/** Verteilt die Zeichen eines Takts auf seine Noten. `held`: was vom Takt davor weitergilt. Ergibt, was in den nächsten geht. */
export function applyLoudness(notes: readonly { at: number; staff: string; velocity: number | null }[], marks: readonly LoudMark[], held: readonly LoudMark[]): LoudMark[] {
  const lasting = marks.filter((m) => !m.accent), accents = marks.filter((m) => m.accent)
  for (const note of notes) {
    if (note.velocity !== null) continue
    const hit = accents.find((m) => m.staff === note.staff && Math.abs(m.at - note.at) <= NEAR)
    note.velocity = (hit ?? latest(lasting.filter((m) => m.at <= note.at + NEAR), note.staff) ?? latest(held, note.staff))?.value ?? DEFAULT_VELOCITY
  }
  if (lasting.length === 0) return [...held]
  const end = Math.max(...lasting.map((m) => m.at)), out = new Map<string, LoudMark>()
  for (const m of lasting) if (m.at >= end - NEAR) out.set(m.staff, { ...m, at: 0 })
  return [...out.values()]
}
