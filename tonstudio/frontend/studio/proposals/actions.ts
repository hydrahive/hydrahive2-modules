// Über Vorschläge entscheiden. Übernehmen ist ein Schritt im Verlauf, alles andere ändert nur den Zustand auf dem Server.
import { placeProposal, type PlacedProposal } from "../../edit/proposals"
import { editSong, useEditNotice } from "../blockActions"
import { useStudio } from "../store"
import { endListening, useListen } from "./listen"
import { accepted, want } from "./report"
import { fullProposal, loadProposals, stateOf, useProposals } from "./store"

const isOpen = (id: string): boolean => {
  const { items, wanted } = useProposals.getState()
  return items?.some((p) => p.id === id && stateOf(p, wanted) === "open") ?? false
}
const quiet = (id: string) => { if (useListen.getState().id === id) endListening() }
/** Wird gerade übernommen: Ein Doppelklick setzt die Noten nicht zweimal. */
const working = new Set<string>()

/** `false`: Es ging nicht, der Grund steht in der Meldung am unteren Rand. */
export async function acceptProposal(id: string): Promise<boolean> {
  if (working.has(id) || !isOpen(id)) return false
  working.add(id)
  try {
    const proposal = await fullProposal(id, true)
    const { song } = useStudio.getState()
    if (!proposal || !song || !isOpen(id)) return false
    // In einem anderen Fenster schon entschieden: Sonst stünden die Noten doppelt im Song.
    if (proposal.state !== "open" && useProposals.getState().wanted[id] === undefined) {
      useEditNotice.setState({ error: null, hint: "proposal_decided", trackId: undefined })
      void loadProposals()
      return false
    }
    endListening()
    const placed: PlacedProposal[] = []
    editSong("proposal", (s) => {
      placed[0] = placeProposal(s, proposal)
      return placed[0].song
    })
    if (!placed[0] || useStudio.getState().song === song) return false
    const { part, pattern } = placed[0]
    accepted(id, { id: part.id, pattern_id: part.pattern_id, name: pattern.name })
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
