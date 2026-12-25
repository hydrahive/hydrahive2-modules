// Vorschläge von Agenten auf dem Server (backend/routes_proposals.py)
import { api } from "@/shared/api-client"
import type { AnyProposal, ArrangementProposal } from "../../edit/arrangement"
import type { LyricsProposal } from "../../edit/lyricsProposal"
import type { MixProposal } from "../../edit/mixProposal"
import type { Proposal, ProposalState } from "../../edit/proposals"

const at = (projectId: string, songId: string) => `/modules/tonstudio/projects/${encodeURIComponent(projectId)}/songs/${songId}/proposals`
const STEP: Record<ProposalState, string> = { accepted: "accept", discarded: "discard", open: "restore" }

export type FullProposal = Proposal | ArrangementProposal | LyricsProposal | MixProposal

export interface ProposalList {
  /** Neueste zuerst */
  proposals: AnyProposal[]
  /** So viele Dateien ließen sich nicht lesen. */
  unreadable: number
}

export const proposalsApi = {
  list: (projectId: string, songId: string): Promise<ProposalList> => api.get<ProposalList>(at(projectId, songId)),
  /** Mit den Noten oder dem Liedtext */
  get: (projectId: string, songId: string, id: string): Promise<FullProposal> => api.get<FullProposal>(`${at(projectId, songId)}/${id}`),
  /** Meldet einen Zustand. `changed` ist falsch, wenn es schon so war. */
  report: (projectId: string, songId: string, id: string, state: ProposalState): Promise<AnyProposal & { changed: boolean }> =>
    api.post<AnyProposal & { changed: boolean }>(`${at(projectId, songId)}/${id}/${STEP[state]}`, {}),
}
