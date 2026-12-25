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

/** Was gerade gilt: alle Zeichen der spätesten Stelle, je System das letzte */
class Current {
  private at = -Infinity
  private readonly own = new Map<string, LoudMark>()
  private last: LoudMark | undefined
  constructor(held: readonly LoudMark[]) { for (const m of held) this.put(m) }

  add(mark: LoudMark): void {
    if (mark.at > this.at + NEAR) {
      this.own.clear()
      this.at = mark.at
    }
    this.put(mark)
  }
  /** Ein `p` zwischen den Systemen eines Klaviers gilt für beide Hände, solange keine ihr eigenes hat. */
  value(staff: string): number { return (this.own.get(staff) ?? this.last)?.value ?? DEFAULT_VELOCITY }
  all(): LoudMark[] { return [...this.own.values()] }
  private put(mark: LoudMark): void { this.own.set(mark.staff, mark); this.last = mark }
}

/** Verteilt die Zeichen eines Takts auf seine Noten. `held`: was vom Takt davor weitergilt. Ergibt, was in den nächsten geht. */
export function applyLoudness(notes: readonly { at: number; staff: string; velocity: number | null }[], marks: readonly LoudMark[], held: readonly LoudMark[]): LoudMark[] {
  const lasting = marks.filter((m) => !m.accent).sort((a, b) => a.at - b.at), accents = new Map<string, number>(), now = new Current(held)
  const place = ({ at, staff }: { at: number; staff: string }) => `${staff}/${Math.round(at)}`
  for (const m of marks) if (m.accent && !accents.has(place(m))) accents.set(place(m), m.value)
  let next = 0
  for (const note of [...notes].sort((a, b) => a.at - b.at)) {
    while (next < lasting.length && lasting[next].at <= note.at + NEAR) now.add(lasting[next++])
    note.velocity ??= accents.get(place(note)) ?? now.value(note.staff)
  }
  while (next < lasting.length) now.add(lasting[next++])
  return now.all()
}
