// Liste der Vorschläge zum offenen Song. Geladen wird beim Öffnen eines Songs, beim Zurückkehren ins Fenster, auf Knopfdruck
// und sonst höchstens jede Minute, solange das Studio zu sehen ist. Gemeldet wird in report.ts.
import { create } from "zustand"
import type { Proposal, ProposalState, ProposalSummary } from "../../edit/proposals"
import { useStudio } from "../store"
import { proposalsApi } from "./api"

export const POLL_MS = 60_000
/** Wer schnell zwischen Fenstern wechselt, löst nicht jedes Mal eine Anfrage aus. */
export const RETURN_GAP_MS = 5_000

interface ProposalsState {
  /** Song, zu dem die Liste gehört */
  songId: string | null
  /** Wie vom Server, `null`: noch nicht geladen */
  items: readonly ProposalSummary[] | null
  unreadable: number
  loading: boolean
  /** Laden ging schief. Eine schon geladene Liste bleibt stehen. */
  error: unknown
  /** Hier entschieden, aber noch nicht gemeldet: Das gilt vor dem, was der Server zuletzt sagte. */
  wanted: Readonly<Record<string, ProposalState>>
  /** Letzte Meldung, die nicht ankam. `waiting`: Sie wird von selbst wiederholt. */
  failed: { error: unknown; waiting: boolean } | null
}
const EMPTY: ProposalsState = { songId: null, items: null, unreadable: 0, loading: false, error: null, wanted: {}, failed: null }
export const useProposals = create<ProposalsState>()(() => EMPTY)
const set = useProposals.setState

/** So steht der Vorschlag für den Nutzer gerade da. */
export const stateOf = (item: ProposalSummary, wanted: ProposalsState["wanted"]): ProposalState => wanted[item.id] ?? item.state
export const openCount = ({ items, wanted }: ProposalsState): number => items?.filter((p) => stateOf(p, wanted) === "open").length ?? 0

/** Zählt Anfragen und Songwechsel: Nur die letzte Antwort zählt. */
let turn = 0
let lastLoad = -Infinity
/** Noten ändern sich nach dem Ablegen nie, einmal geholt genügt. */
const full = new Map<string, Proposal>()

export async function loadProposals(): Promise<void> {
  const { projectId, song } = useStudio.getState()
  if (!song) return
  const mine = ++turn
  lastLoad = Date.now()
  set({ loading: true })
  try {
    const { proposals, unreadable } = await proposalsApi.list(projectId, song.id)
    if (mine === turn) set({ songId: song.id, items: proposals, unreadable, loading: false, error: null })
  } catch (error) {
    if (mine === turn) set({ loading: false, error })
  }
}

/** Antwort auf eine Meldung. Eine Liste, die noch unterwegs ist, kann davon nichts wissen und wird neu geholt. */
export function serverSaid(songId: string, item: ProposalSummary): void {
  const { items, loading } = useProposals.getState()
  if (useProposals.getState().songId !== songId || !items) return
  set({ items: items.map((p) => (p.id === item.id ? { ...p, state: item.state, updated_at: item.updated_at } : p)) })
  if (loading) void loadProposals()
}

/** Der Vorschlag mit Noten. `null`: Inzwischen ist ein anderer Song offen. `fresh`: Fragt noch einmal nach, wie er jetzt steht. */
export async function fullProposal(id: string, fresh = false): Promise<Proposal | null> {
  const { projectId, song } = useStudio.getState()
  if (!song) return null
  const known = full.get(id)
  if (known && !fresh) return known
  const found = await proposalsApi.get(projectId, song.id, id).catch((error: unknown) => {
    // Ohne Verbindung genügt, was schon da ist.
    if (known && error instanceof TypeError) return known
    throw error
  })
  if (useStudio.getState().song?.id !== song.id) return null
  full.set(id, found)
  return found
}

useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id === before?.id) return
  turn++
  lastLoad = -Infinity
  full.clear()
  set({ ...EMPTY, songId: song?.id ?? null })
})

/** Hält die Liste aktuell, solange das Studio zu sehen ist. Ergibt das Aufräumen. */
export function watchProposals(): () => void {
  const visible = () => document.visibilityState !== "hidden"
  const since = () => Date.now() - lastLoad
  const back = () => { if (visible() && since() >= RETURN_GAP_MS) void loadProposals() }
  const stop = useStudio.subscribe(({ song }, { song: before }) => { if (song && song.id !== before?.id) void loadProposals() })
  // Im verborgenen Fenster fragt niemand, beim Zurückkehren holt `back` es nach.
  const timer = setInterval(() => { if (visible() && since() >= POLL_MS / 2) void loadProposals() }, POLL_MS)
  document.addEventListener("visibilitychange", back)
  window.addEventListener("focus", back)
  void loadProposals()
  return () => {
    stop()
    clearInterval(timer)
    document.removeEventListener("visibilitychange", back)
    window.removeEventListener("focus", back)
  }
}
