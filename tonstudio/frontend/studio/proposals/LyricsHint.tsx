import { Lightbulb } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useLyricsProposals } from "./useGhosts"
import { showProposal } from "./window"

/** Vorgeschlagener Liedtext blass beim Liedtext. Ein Klick zeigt ihn im Fenster. Bei mehreren steht hier der neueste. */
export function LyricsHint() {
  const { t } = useTranslation("tonstudio")
  const [newest, ...others] = useLyricsProposals()
  if (!newest) return null
  const { id, title } = newest
  const plain = { interpolation: { escapeValue: false } }
  const open = t("proposal_lyrics_open", { title, ...plain })
  const rest = others.length > 0 ? t("proposal_order_more", { count: others.length }) : ""
  return (
    <button
      type="button" data-lyrics-hint={id} aria-label={rest ? `${open}, ${rest}` : open} title={open} onClick={() => showProposal(id)}
      className="flex min-w-0 items-center gap-2 rounded-[6px] border border-dashed border-[rgb(var(--hh-s-rand-hover,70_97_127))] px-2 py-1 text-left text-xs text-[#9aa7bc] outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
    >
      <Lightbulb size={14} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{t("proposal_ghost", { title, ...plain })}</span>
      {rest && <span className="shrink-0">{rest}</span>}
    </button>
  )
}
