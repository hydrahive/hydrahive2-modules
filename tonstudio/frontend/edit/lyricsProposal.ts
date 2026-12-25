// Vorgeschlagener Liedtext (`Lyrics` in backend/proposal_model.py). Alle Texte stammen vom Agenten und sind nur Daten.
import { splitLyrics } from "../core/lyrics"
import type { Section } from "../types"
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

/** Zeichen, die die Schreibrichtung umdrehen (`_TURNING` in backend/proposal_model.py). In Vorschlägen fehlen sie. */
const TURNING = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/** Der Text, wie ihn ein Vorschlag enthielte. Sonst gälten Zeilen als geändert, die genau gleich aussehen. */
export const withoutTurning = (text: string): string => text.replace(TURNING, "")

/** Steht im Song inzwischen ein anderer Liedtext als beim Ablegen? */
export const lyricsMoved = (now: string, { before }: LyricsProposal): boolean => withoutTurning(now) !== before

const marksOf = (text: string) => new Set(splitLyrics(text).flatMap(({ mark }) => (mark === null ? [] : [mark])))
/** Abschnitte des Songs, deren Marke es im neuen Text nicht mehr gibt */
export function unlinked(sections: readonly Section[], now: string, next: string): Section[] {
  const old = marksOf(now), kept = marksOf(next)
  return sections.filter(({ lyrics_section: mark }) => mark !== null && old.has(mark) && !kept.has(mark))
}
