// Vorgeschlagener Songablauf als reine Funktion für `useStudio.change`: die Abschnitte des Songs in neuer Reihenfolge, auch
// mehrfach oder weggelassen. Umgebaut wird mit `rearrange`, alle Spuren, Akkorde und Tempi wandern also mit.
import type { Section, Song } from "../types"
import { place, rearrange, type Piece, type Placed } from "./arrange"
import { EditError } from "./errors"
import { LIMITS } from "./limits"
import type { LyricsSummary } from "./lyricsProposal"
import type { MixProposal } from "./mixProposal"
import type { ProposalBase, ProposalSummary } from "./proposals"

/** Abschnitt, wie er beim Ablegen im Song stand */
export type SectionThen = Pick<Section, "id" | "name" | "tick_start" | "tick_end">

/** Wie auf dem Server (`Arrangement` in backend/proposal_model.py), in Liste und Einzelansicht gleich */
export interface ArrangementProposal extends ProposalBase {
  kind: "arrangement"
  /** Alle Abschnitte des Songs beim Ablegen, der Reihe nach */
  sections: SectionThen[]
  /** Ihre IDs, wie sie danach aufeinander folgen, höchstens `LIMITS.sections` */
  order: string[]
}
/** Alles, was in der Liste des Servers stehen kann */
export type AnyProposal = ProposalSummary | ArrangementProposal | LyricsSummary | MixProposal
/** Was das Studio schon zeigen, anhören und übernehmen kann. Der Mix fehlt noch. */
export type ShownProposal = Exclude<AnyProposal, MixProposal>

export const isArrangement = <T extends { kind: string }>(proposal: T | ArrangementProposal): proposal is ArrangementProposal => proposal.kind === "arrangement"

/** Abschnitte des Songs der Reihe nach, wenn sie noch so stehen wie beim Ablegen. Auch ein neuer Abschnitt zählt als Änderung. */
function sameSections(song: Song, then: readonly SectionThen[]): Section[] | null {
  const now = [...song.sections].sort((a, b) => a.tick_start - b.tick_start)
  const same = now.length === then.length && now.every((s, i) =>
    s.id === then[i].id && s.name === then[i].name && s.tick_start === then[i].tick_start && s.tick_end === then[i].tick_end)
  return same ? now : null
}

/** Was dem Übernehmen im Weg steht, bevor gerechnet wird */
export const arrangementProblem = (song: Song, proposal: ArrangementProposal): EditError | null =>
  sameSections(song, proposal.sections) ? null : new EditError("proposal_sections", 0)

/**
 * Der Song mit dem vorgeschlagenen Ablauf. Was vor dem ersten Abschnitt liegt, bleibt am Anfang, was hinter dem letzten liegt, am
 * Ende. Eine Lücke zwischen zwei Abschnitten hängt am Abschnitt davor: Sie wandert, wiederholt sich und entfällt mit ihm.
 */
export function withArrangement(song: Song, proposal: ArrangementProposal): Song {
  const sections = sameSections(song, proposal.sections)
  if (!sections) throw new EditError("proposal_sections", 0)
  if (proposal.order.length > LIMITS.sections) throw new EditError("sections", LIMITS.sections)
  return rearrange(song, piecesOf(proposal))
}

/** Was mit jedem Abschnitt wandert: er selbst und die Lücke bis zum nächsten */
export const spansOf = ({ sections }: Pick<ArrangementProposal, "sections">): Map<string, Piece> =>
  new Map(sections.map((s, i) => [s.id, { from: s.tick_start, to: sections[i + 1]?.tick_start ?? s.tick_end }]))

function piecesOf(proposal: ArrangementProposal): Piece[] {
  const { sections, order } = proposal
  const spans = spansOf(proposal)
  const middle = order.map((id) => {
    const span = spans.get(id)
    if (!span) throw new EditError("proposal_sections", 0)
    return span
  })
  return [{ from: 0, to: sections[0].tick_start }, ...middle, { from: sections[sections.length - 1].tick_end, to: Infinity }]
}

/** Songstellen im vorgeschlagenen Ablauf und im Song, wie er jetzt dasteht. Wer den Ablauf anhört, sieht so, welcher Abschnitt gerade klingt. */
export interface Places {
  /** Stelle im Ablauf → dieselbe Musik im Song */
  shown(tick: number): number
  /** Und zurück. Kommt sie mehrmals vor, gilt die nächste an `near`. Fällt sie weg, geht es mit dem weiter, was im Song danach kommt. */
  heard(tick: number, near: number): number
  /** Wo im Ablauf die einzelnen Abschnitte beginnen */
  starts: number[]
  /** Bis hierhin gleicht der Ablauf dem Song. */
  same: number
}

export function placesOf(proposal: ArrangementProposal): Places {
  const pieces = piecesOf(proposal)
  const placed: Placed[] = place(pieces)
  const starts: number[] = []
  pieces.slice(0, -1).reduce((at, { from, to }, i) => { if (i > 0) starts.push(at); return at + to - from }, 0)
  return {
    starts,
    same: placed[0].from === 0 ? placed[1]?.at ?? Infinity : 0,
    shown(tick) {
      const piece = placed.findLast((p) => p.at <= tick) ?? placed[0]
      return piece.from + tick - piece.at
    },
    heard(tick, near) {
      const found = placed.filter((p) => p.from <= tick && tick < p.to).map((p) => p.at + tick - p.from)
      if (found.length > 0) return found.reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a))
      return placed.filter((p) => p.from > tick).reduce((a, b) => (b.from < a.from ? b : a)).at
    },
  }
}
