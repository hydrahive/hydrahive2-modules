// Offenes Menü und Namensfeld eines Abschnitts. Ablauf-Liste und Abschnittsleiste der Zeitachse öffnen dasselbe.
import { create } from "zustand"
import type { Place } from "./Menu"
import { useStudio } from "./store"

interface SectionMenuState {
  menu: { id: string; place: Place } | null
  /** Abschnitt, dessen Name gerade geändert wird */
  naming: string | null
}

export const useSectionMenu = create<SectionMenuState>()(() => ({ menu: null, naming: null }))

// Abschnitte heißen in jedem Song „s1“, „s2“ …: Beim Songwechsel darf nichts offen bleiben.
useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id !== before?.id) useSectionMenu.setState({ menu: null, naming: null })
})
