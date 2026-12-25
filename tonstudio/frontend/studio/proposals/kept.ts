// Meldungen an den Server, die noch nicht angekommen sind. Sie liegen auch im Browser, sonst stünden nach dem Neuladen die Noten im
// Song und der Vorschlag gälte wieder als offen: Noch einmal übernommen, lägen sie doppelt. Je Meldung ein Eintrag, damit sich
// zwei Fenster nichts überschreiben.
import { useAuthStore } from "@/features/auth/useAuthStore"
import { hasMix } from "../../edit/mixProposal"
import type { ProposalState } from "../../edit/proposals"
import type { Part, Section, Song } from "../../types"

const PREFIX = "tonstudio-proposal-"
const STATES: readonly unknown[] = ["open", "accepted", "discarded"]

/** Der Block, den das Übernehmen in den Song setzt. `name`: sein Pattern. Ein anderes Fenster kann dieselben Kennungen vergeben haben. */
export type BlockTrace = Pick<Part, "id" | "pattern_id"> & { name: string }
/**
 * Woran sich erkennen lässt, dass das Übernehmen im Song steht: der neue Block, bei einem Ablauf alle Abschnitte danach, bei einem Mix
 * die Regler (`mixStamp`)
 */
export type Trace = BlockTrace | { sections: string } | { mix: string }

export const sectionsTrace = (sections: readonly Section[]): Trace => ({ sections: sections.map((s) => `${s.id} ${s.tick_start} ${s.tick_end}`).join() })
export interface Kept {
  state: ProposalState
  /** Der Song dazu ist gespeichert. Sonst muss erst nachgesehen werden, ob die Noten darin stehen. */
  ready: boolean
  trace: Trace | null
}

const slot = (songId: string, id: string) => `${PREFIX}${songId}-${id}`
const user = () => useAuthStore.getState().username

export function keepReport(songId: string, id: string, { state, ready, trace }: Kept): void {
  try {
    localStorage.setItem(slot(songId, id), JSON.stringify({ user: user(), state, ready, trace }))
  } catch {
    // Gesperrter oder voller Speicher: Dann gilt die Meldung nur, solange die Seite offen ist.
  }
}

export function forgetReport(songId: string, id: string): void {
  try {
    localStorage.removeItem(slot(songId, id))
  } catch {
    // siehe oben
  }
}

/** Liegengebliebene Meldungen dieses Nutzers zu einem Song */
export function keptReports(songId: string): [id: string, kept: Kept][] {
  const found: [string, Kept][] = []
  try {
    const start = slot(songId, "")
    for (const name of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))) {
      if (!name?.startsWith(start)) continue
      const id = name.slice(start.length)
      const kept = parse(localStorage.getItem(name))
      if (!kept) forgetReport(songId, id)
      else if (kept.user === user()) found.push([id, kept])
    }
  } catch {
    // siehe oben
  }
  return found
}

function parse(text: string | null): (Kept & { user: unknown }) | null {
  try {
    const { user, state, ready, trace } = JSON.parse(text ?? "") as Record<string, unknown>
    if (!STATES.includes(state)) return null
    const { id, pattern_id, name, sections, mix } = (trace ?? {}) as Partial<BlockTrace & { sections: string; mix: string }>
    const known = typeof sections === "string" ? { sections } : typeof mix === "string" ? { mix }
      : typeof id === "string" && typeof pattern_id === "string" && typeof name === "string" ? { id, pattern_id, name } : null
    return { user, state: state as ProposalState, ready: ready === true, trace: known }
  } catch {
    return null
  }
}

/** Steht das Übernommene im Song? */
export const holds = (song: Song, trace: Trace): boolean =>
  "mix" in trace ? hasMix(song, trace.mix)
  : "sections" in trace ? (sectionsTrace(song.sections) as { sections: string }).sections === trace.sections : song.patterns[trace.pattern_id]?.name === trace.name
  && song.tracks.some((t) => t.kind === "midi" && t.parts.some((p) => p.id === trace.id && p.pattern_id === trace.pattern_id))
