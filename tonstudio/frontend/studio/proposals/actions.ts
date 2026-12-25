// Über Vorschläge entscheiden. Übernehmen ist ein Schritt im Verlauf, bei einem Liedtext eine neue Version davon, alles andere ändert nur den Zustand auf dem Server.
import { isArrangement, withArrangement, type ArrangementProposal } from "../../edit/arrangement"
import { isLyrics, type LyricsProposal } from "../../edit/lyricsProposal"
import { isMix, mixStamp, withMixProposal, type MixProposal } from "../../edit/mixProposal"
import { placeProposal, type PlacedProposal, type Proposal } from "../../edit/proposals"
import { editSong, useEditNotice } from "../blockActions"
import { replaceLyrics } from "../lyrics/lyricsStore"
import { useStudio } from "../store"
import { endListening, useListen } from "./listen"
import { sectionsTrace, type Trace } from "./kept"
import { accepted, told, want } from "./report"
import { fullProposal, loadProposals, stateOf, useProposals } from "./store"

const isOpen = (id: string): boolean => {
  const { items, wanted } = useProposals.getState()
  return items?.some((p) => p.id === id && stateOf(p, wanted) === "open") ?? false
}
const quiet = (id: string) => { if (useListen.getState().id === id) endListening() }
/** Wird gerade übernommen: Ein Doppelklick setzt die Noten nicht zweimal. */
const working = new Set<string>()

function placed(proposal: Proposal): Trace | null {
  const done: PlacedProposal[] = []
  editSong("proposal", (s) => {
    done[0] = placeProposal(s, proposal)
    return done[0].song
  })
  return done[0] ? { id: done[0].part.id, pattern_id: done[0].part.pattern_id, name: done[0].pattern.name } : null
}

/** Heißt wie die Schritte aus der Ablauf-Liste `section_…`: Nur die nehmen eingefrorene Spuren mit. */
function rearranged(proposal: ArrangementProposal): Trace {
  editSong("section_proposal", (s) => withArrangement(s, proposal))
  return sectionsTrace(useStudio.getState().song?.sections ?? [])
}

function mixed(proposal: MixProposal): Trace {
  editSong("mix_proposal", (s) => withMixProposal(s, proposal))
  return { mix: mixStamp(proposal) }
}

/** Der Liedtext steht nicht im Song: Er wird sofort gespeichert, und Rückgängig betrifft ihn nicht. */
async function rewritten({ id, text }: LyricsProposal, projectId: string, songId: string): Promise<boolean> {
  const said = await replaceLyrics(songId, text)
  if (said === "saved") told(projectId, songId, id, "accepted")
  else useEditNotice.setState({ error: null, hint: said === "changed" ? "proposal_lyrics_changed" : "proposal_lyrics_unsaved", trackId: undefined })
  return said === "saved"
}

/** `false`: Es ging nicht, der Grund steht in der Meldung am unteren Rand. */
export async function acceptProposal(id: string): Promise<boolean> {
  if (working.has(id) || !isOpen(id)) return false
  working.add(id)
  try {
    const proposal = await fullProposal(id, true)
    const { song, projectId } = useStudio.getState()
    if (!proposal || !song || !isOpen(id)) return false
    // In einem anderen Fenster schon entschieden: Sonst stünden die Noten doppelt im Song.
    if (proposal.state !== "open" && useProposals.getState().wanted[id] === undefined) {
      useEditNotice.setState({ error: null, hint: "proposal_decided", trackId: undefined })
      void loadProposals()
      return false
    }
    if (isLyrics(proposal)) return await rewritten(proposal, projectId, song.id)
    endListening()
    const trace = isArrangement(proposal) ? rearranged(proposal) : isMix(proposal) ? mixed(proposal) : placed(proposal)
    if (!trace || useStudio.getState().song === song) return false
    accepted(id, trace)
    return true
  } catch (error) {
    useEditNotice.setState({ error, hint: null, trackId: undefined })
    return false
  } finally {
    working.delete(id)
  }
}

export function discardProposal(id: string): void {
  quiet(id)
  want(id, "discarded")
}
export const restoreProposal = (id: string): void => want(id, "open")
