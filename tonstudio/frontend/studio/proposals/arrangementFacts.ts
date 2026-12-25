// Was ein vorgeschlagener Ablauf für den Song bedeutet: Länge vorher und nachher und was wegfällt. Reine Funktionen.
import { tempoClock } from "../../core/time"
import { spansOf, type ArrangementProposal, type SectionThen } from "../../edit/arrangement"
import type { Song } from "../../types"
import { songEnd } from "../facts"

export interface ArrangementFacts {
  /** Länge in Sekunden */
  before: number
  after: number
  /** Kommen im neuen Ablauf nicht vor */
  dropped: SectionThen[]
}

export function arrangementFacts(song: Song, proposal: ArrangementProposal): ArrangementFacts {
  const { sections, order } = proposal
  const clock = tempoClock(song.tempo_map)
  const lengths = new Map([...spansOf(proposal)].map(([id, { from, to }]) => [id, clock.toSeconds(to) - clock.toSeconds(from)]))
  const sum = (ids: readonly string[]) => ids.reduce((n, id) => n + (lengths.get(id) ?? 0), 0)
  const before = clock.toSeconds(Math.max(songEnd(song), sections[sections.length - 1].tick_end))
  return { before, after: before - sum(sections.map((s) => s.id)) + sum(order), dropped: sections.filter((s) => !order.includes(s.id)) }
}

/** 83,4 s → 1:23 */
export function minutes(seconds: number): string {
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`
}
