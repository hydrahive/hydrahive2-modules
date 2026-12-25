// Liste der Vorschläge zum offenen Song. Geladen wird beim Öffnen eines Songs, beim Zurückkehren ins Fenster, auf Knopfdruck
// und sonst höchstens jede Minute, solange das Studio zu sehen ist. Gemeldet wird in report.ts.
import { create } from "zustand"
import { isArrangement, type AnyProposal, type ArrangementProposal, type ShownProposal } from "../../edit/arrangement"
import { isLyrics, type LyricsProposal } from "../../edit/lyricsProposal"
import { isMix } from "../../edit/mixProposal"
import type { Proposal, ProposalState } from "../../edit/proposals"
import { useStudio } from "../store"
import { proposalsApi, type FullProposal } from "./api"

export const POLL_MS = 60_000
/** Wer schnell zwischen Fenstern wechselt, löst nicht jedes Mal eine Anfrage aus. */
export const RETURN_GAP_MS = 5_000

interface ProposalsState {
  /** Song, zu dem die Liste gehört */
  songId: string | null
  /** Wie vom Server, `null`: noch nicht geladen. Vorschläge für den Mix fehlen, bis die Oberfläche sie zeigen kann. */
  items: readonly ShownProposal[] | null
  unreadable: number
  loading: boolean
  /** Laden ging schief. Eine schon geladene Liste bleibt stehen. */
  error: unknown
  /** Hier entschieden, aber noch nicht gemeldet: Das gilt vor dem, was der Server zuletzt sagte. */
  wanted: Readonly<Record<string, ProposalState>>
  /** Letzte Meldung, die nicht ankam. `waiting`: Sie wird von selbst wiederholt. */
  failed: { error: unknown; waiting: boolean } | null
  /** Schon geholte Vorschläge mit Noten. Die ändern sich nach dem Ablegen nie, einmal geholt genügt. */
  full: Readonly<Record<string, Proposal>>
  /** Dasselbe für vorgeschlagene Liedtexte */
  texts: Readonly<Record<string, LyricsProposal>>
}
const EMPTY: ProposalsState = { songId: null, items: null, unreadable: 0, loading: false, error: null, wanted: {}, failed: null, full: {}, texts: {} }
export const useProposals = create<ProposalsState>()(() => EMPTY)
const set = useProposals.setState

/** So steht der Vorschlag für den Nutzer gerade da. */
export const stateOf = (item: AnyProposal, wanted: ProposalsState["wanted"]): ProposalState => wanted[item.id] ?? item.state
export const openCount = ({ items, wanted }: ProposalsState): number => items?.filter((p) => stateOf(p, wanted) === "open").length ?? 0

/** Zählt Anfragen und Songwechsel: Nur die letzte Antwort zählt. */
let turn = 0
let lastLoad = -Infinity

export async function loadProposals(): Promise<void> {
  const { projectId, song } = useStudio.getState()
  if (!song) return
  const mine = ++turn
  lastLoad = Date.now()
  set({ loading: true })
  try {
    const { proposals, unreadable } = await proposalsApi.list(projectId, song.id)
    if (mine === turn) set({ songId: song.id, items: proposals.filter((p): p is ShownProposal => !isMix(p)), unreadable, loading: false, error: null })
  } catch (error) {
    if (mine === turn) set({ loading: false, error })
  }
}

/** Antwort auf eine Meldung. Eine Liste, die noch unterwegs ist, kann davon nichts wissen und wird neu geholt. */
export function serverSaid(songId: string, item: AnyProposal): void {
  const { items, loading } = useProposals.getState()
  if (useProposals.getState().songId !== songId) return
  if (items) set({ items: items.map((p) => (p.id === item.id ? { ...p, state: item.state, updated_at: item.updated_at } : p)) })
  if (loading) void loadProposals()
}

/** Der Vorschlag mit Noten oder Liedtext. `null`: Inzwischen ist ein anderer Song offen. `fresh`: Fragt noch einmal nach, wie er jetzt steht. */
export async function fullProposal(id: string, fresh = false): Promise<FullProposal | null> {
  const { projectId, song } = useStudio.getState()
  if (!song) return null
  const { full, texts, items } = useProposals.getState()
  // Ein Ablauf hat keine Noten und steht schon ganz in der Liste.
  const known = (full[id] as Proposal | undefined) ?? (texts[id] as LyricsProposal | undefined) ?? items?.find((p) => p.id === id && isArrangement(p)) as ArrangementProposal | undefined
  if (known && !fresh) return known
  const found = await proposalsApi.get(projectId, song.id, id).catch((error: unknown) => {
    // Ohne Verbindung genügt, was schon da ist.
    if (known && error instanceof TypeError) return known
    throw error
  })
  if (useStudio.getState().song?.id !== song.id) return null
  if (isLyrics(found)) set({ texts: { ...useProposals.getState().texts, [id]: found } })
  else if (!isArrangement(found)) set({ full: { ...useProposals.getState().full, [id]: found } })
  return found
}

let fetching = false
/** Holt nacheinander die Noten der offenen Vorschläge, damit sie blass im Song stehen. Was nicht ankommt, versucht das nächste Laden wieder. */
async function fetchNotes(): Promise<void> {
  if (fetching) return
  fetching = true
  const tried = new Set<string>()
  try {
    for (;;) {
      const { items, wanted, full } = useProposals.getState()
      const next = items?.find((p) => !isArrangement(p) && !isLyrics(p) && stateOf(p, wanted) === "open" && !full[p.id] && !tried.has(p.id))
      if (!next) return
      tried.add(next.id)
      // Ohne Noten bleibt der leere Rahmen stehen. Den Grund nennt das Fenster beim Anhören oder Übernehmen.
      await fullProposal(next.id).catch(() => null)
    }
  } finally {
    fetching = false
  }
}

useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id === before?.id) return
  turn++
  lastLoad = -Infinity
  set({ ...EMPTY, songId: song?.id ?? null })
})

/** Hält die Liste aktuell, solange das Studio zu sehen ist. Ergibt das Aufräumen. */
export function watchProposals(): () => void {
  const visible = () => document.visibilityState !== "hidden"
  const since = () => Date.now() - lastLoad
  const back = () => { if (visible() && since() >= RETURN_GAP_MS) void loadProposals() }
  const stop = useStudio.subscribe(({ song }, { song: before }) => { if (song && song.id !== before?.id) void loadProposals() })
  const stopNotes = useProposals.subscribe((now, old) => { if (now.items !== old.items || now.wanted !== old.wanted) void fetchNotes() })
  // Im verborgenen Fenster fragt niemand, beim Zurückkehren holt `back` es nach.
  const timer = setInterval(() => { if (visible() && since() >= POLL_MS / 2) void loadProposals() }, POLL_MS)
  document.addEventListener("visibilitychange", back)
  window.addEventListener("focus", back)
  void loadProposals()
  return () => {
    stop()
    stopNotes()
    clearInterval(timer)
    document.removeEventListener("visibilitychange", back)
    window.removeEventListener("focus", back)
  }
}
