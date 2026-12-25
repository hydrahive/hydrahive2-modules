import { Lightbulb } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { ProposalSummary } from "../../edit/proposals"
import { ROW_GAP, ROW_HEIGHT } from "../timeline/layout"
import { showProposal } from "./window"

/** Zeilen unter der Spurliste für Vorschläge mit neuer Spur, auf gleicher Höhe wie ihre blassen Blöcke. `first`: Darüber steht keine Spur. */
export function GhostTracks({ items, first }: { items: readonly ProposalSummary[]; first: boolean }) {
  const { t } = useTranslation("tonstudio")
  if (items.length === 0) return null
  const plain = { interpolation: { escapeValue: false } }
  return (
    <ul aria-label={t("proposals_new_tracks")} className="flex flex-col" style={{ gap: ROW_GAP, marginTop: first ? 0 : ROW_GAP }}>
      {items.map(({ id, title, target }) => (
        <li key={id} data-ghost-track={id} style={{ height: ROW_HEIGHT }}>
          <button
            type="button" aria-label={t("proposal_ghost_open", { title, ...plain })} onClick={() => showProposal(id)}
            className="flex h-full w-full min-w-0 items-center gap-2 rounded-[4px] border border-dashed border-[rgb(var(--hh-s-rand-hover,70_97_127))] px-3 text-left text-xs text-[#9aa7bc] outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
          >
            <Lightbulb size={14} aria-hidden className="shrink-0" />
            <span className="flex min-w-0 flex-col">
              <b className="truncate text-[#e8eef8]">{t("proposal_new_track", { name: target.new_track?.name ?? "", ...plain })}</b>
              <span className="truncate">{t("proposal_ghost", { title, ...plain })}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
