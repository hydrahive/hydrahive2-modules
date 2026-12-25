// Vorgeschlagener Songablauf als reine Funktion für `useStudio.change`: die Abschnitte des Songs in neuer Reihenfolge, auch
// mehrfach oder weggelassen. Umgebaut wird mit `rearrange`, alle Spuren, Akkorde und Tempi wandern also mit.
import type { Section, Song } from "../types"
import { rearrange, type Piece } from "./arrange"
import { EditError } from "./errors"
import { LIMITS } from "./limits"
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
export type AnyProposal = ProposalSummary | ArrangementProposal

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
  const pieces = new Map(sections.map((s, i): [string, Piece] => [s.id, { from: s.tick_start, to: sections[i + 1]?.tick_start ?? s.tick_end }]))
  const middle = proposal.order.map((id) => {
    const piece = pieces.get(id)
    if (!piece) throw new EditError("proposal_sections", 0)
    return { ...piece }
  })
  return rearrange(song, [{ from: 0, to: sections[0].tick_start }, ...middle, { from: sections[sections.length - 1].tick_end, to: Infinity }])
}
