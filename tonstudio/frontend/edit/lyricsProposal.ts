// Vorgeschlagener Liedtext (`Lyrics` in backend/proposal_model.py). Alle Texte stammen vom Agenten und sind nur Daten.
import type { ProposalBase } from "./proposals"

/** In der Liste stehen nur die Zeilenzahlen, ein leerer Text hat 0. */
export interface LyricsSummary extends ProposalBase {
  kind: "lyrics"
  lines: number
  lines_before: number
}

/** Einzelansicht mit den Texten selbst */
export interface LyricsProposal extends ProposalBase {
  kind: "lyrics"
  /** Der ganze neue Liedtext */
  text: string
  /** Galt beim Ablegen, ohne Zeichen, die die Schreibrichtung umdrehen */
  before: string
}

/** Für Liste und Einzelansicht */
export const isLyrics = <T extends { kind: string }>(proposal: T): proposal is Extract<T, { kind: "lyrics" }> => proposal.kind === "lyrics"
