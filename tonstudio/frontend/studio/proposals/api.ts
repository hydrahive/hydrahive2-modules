// Vorschläge von Agenten auf dem Server (backend/routes_proposals.py)
import { api } from "@/shared/api-client"
import type { AnyProposal } from "../../edit/arrangement"
import type { Proposal, ProposalState, ProposalSummary } from "../../edit/proposals"

const at = (projectId: string, songId: string) => `/modules/tonstudio/projects/${encodeURIComponent(projectId)}/songs/${songId}/proposals`
const STEP: Record<ProposalState, string> = { accepted: "accept", discarded: "discard", open: "restore" }

export interface ProposalList {
  /** Neueste zuerst */
  proposals: AnyProposal[]
  /** So viele Dateien ließen sich nicht lesen. */
  unreadable: number
}

export const proposalsApi = {
  list: (projectId: string, songId: string): Promise<ProposalList> => api.get<ProposalList>(at(projectId, songId)),
  /** Mit den Noten */
  get: (projectId: string, songId: string, id: string): Promise<Proposal> => api.get<Proposal>(`${at(projectId, songId)}/${id}`),
  /** Meldet einen Zustand. `changed` ist falsch, wenn es schon so war. */
  report: (projectId: string, songId: string, id: string, state: ProposalState): Promise<ProposalSummary & { changed: boolean }> =>
    api.post<ProposalSummary & { changed: boolean }>(`${at(projectId, songId)}/${id}/${STEP[state]}`, {}),
}
