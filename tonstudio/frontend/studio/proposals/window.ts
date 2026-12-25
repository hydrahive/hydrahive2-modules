// Ist das Fenster der Vorschläge offen, und welcher wurde im Song angeklickt?
import { create } from "zustand"

interface WindowState {
  open: boolean
  /** Bei jedem Klick ein neues Objekt, damit auch der zweite Klick auf denselben Vorschlag seine Zeile ins Bild holt */
  shown: { id: string } | null
}
export const useProposalsWindow = create<WindowState>()(() => ({ open: false, shown: null }))

export const openProposals = (): void => useProposalsWindow.setState({ open: true, shown: null })
export const closeProposals = (): void => useProposalsWindow.setState({ open: false, shown: null })
export const showProposal = (id: string): void => useProposalsWindow.setState({ open: true, shown: { id } })
