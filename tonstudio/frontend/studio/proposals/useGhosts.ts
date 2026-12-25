// Offene Vorschläge für die Zeitachse und die Spurliste. Beide nehmen dieselbe Reihenfolge, damit ihre Zeilen nebeneinander liegen.
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { isArrangement, type ArrangementProposal } from "../../edit/arrangement"
import { isLyrics, type LyricsSummary } from "../../edit/lyricsProposal"
import { isMix, mixSteps, type MixProposal } from "../../edit/mixProposal"
import type { ProposalSummary } from "../../edit/proposals"
import type { Song } from "../../types"
import { keyOf } from "../mixer/mixLevels"
import { buildGhosts, type Ghosts } from "../timeline/ghosts"
import type { Scene } from "../timeline/scene"
import { useListen } from "./listen"
import { stateOf, useProposals } from "./store"

/** Vorschläge mit Noten, der älteste zuerst: Ein neuer Vorschlag kommt unten dazu, statt die anderen Zeilen zu verschieben. */
function useOpen(): readonly ProposalSummary[] {
  const items = useProposals((s) => s.items)
  const wanted = useProposals((s) => s.wanted)
  return useMemo(() => (items ?? []).filter((p): p is ProposalSummary => !isArrangement(p) && !isLyrics(p) && !isMix(p) && stateOf(p, wanted) === "open").reverse(), [items, wanted])
}

/** Vorschläge für den Songablauf, der neueste zuerst */
export function useArrangements(): readonly ArrangementProposal[] {
  const items = useProposals((s) => s.items)
  const wanted = useProposals((s) => s.wanted)
  return useMemo(() => (items ?? []).filter((p): p is ArrangementProposal => isArrangement(p) && stateOf(p, wanted) === "open"), [items, wanted])
}

/** Vorschläge für den Liedtext, der neueste zuerst */
export function useLyricsProposals(): readonly LyricsSummary[] {
  const items = useProposals((s) => s.items)
  const wanted = useProposals((s) => s.wanted)
  return useMemo(() => (items ?? []).filter((p): p is LyricsSummary => isLyrics(p) && stateOf(p, wanted) === "open"), [items, wanted])
}

/** Vorschläge für den Mix, der neueste zuerst */
export function useMixProposals(): readonly MixProposal[] {
  const items = useProposals((s) => s.items)
  const wanted = useProposals((s) => s.wanted)
  return useMemo(() => (items ?? []).filter((p): p is MixProposal => isMix(p) && stateOf(p, wanted) === "open"), [items, wanted])
}

/** Vorgeschlagene Lautstärken des neuesten Mix, die vom Fader abweichen. Schlüssel wie `keyOf` im Mischpult */
export function useFaderGhosts(song: Song): ReadonlyMap<string, number> {
  const [newest] = useMixProposals()
  return useMemo(() => new Map(newest ? mixSteps(song, newest).flatMap(({ change, control, now, after }): [string, number][] =>
    (control === "gain_db" && now !== after ? [[keyOf(change.kind, change.id ?? ""), after as number]] : [])) : []), [newest, song])
}

/** Vorschläge, die eine neue Spur mitbringen */
export function useNewTracks(): readonly ProposalSummary[] {
  const open = useOpen()
  return useMemo(() => open.filter((p) => p.target.new_track), [open])
}

export function useGhosts(song: Song, scene: Scene): Ghosts {
  const { t } = useTranslation("tonstudio")
  const open = useOpen()
  const full = useProposals((s) => s.full)
  const heard = useListen((s) => s.id)
  return useMemo(
    () => buildGhosts(song, scene, open, full, heard, (title) => t("proposal_ghost", { title, interpolation: { escapeValue: false } })),
    [song, scene, open, full, heard, t])
}
