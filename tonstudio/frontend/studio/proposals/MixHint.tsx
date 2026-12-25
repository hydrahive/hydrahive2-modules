import { Lightbulb } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useMixProposals } from "./useGhosts"
import { showProposal } from "./window"

/** Vorgeschlagener Mix blass im Mischpult. Ein Klick zeigt ihn im Fenster. Bei mehreren steht hier der neueste. */
export function MixHint() {
  const { t } = useTranslation("tonstudio")
  const [newest, ...others] = useMixProposals()
  if (!newest) return null
  const { id, title } = newest
  const plain = { interpolation: { escapeValue: false } }
  const open = t("proposal_mix_open", { title, ...plain })
  const rest = others.length > 0 ? t("proposal_order_more", { count: others.length }) : ""
  return (
    <button
      type="button" data-mix-hint={id} aria-label={rest ? `${open}, ${rest}` : open} title={open} onClick={() => showProposal(id)}
      className="flex h-6 min-w-0 max-w-64 shrink-0 items-center gap-1.5 self-center rounded-[4px] border border-dashed border-[rgb(var(--hh-s-rand-hover,70_97_127))] px-2 text-left text-xs text-[#9aa7bc] outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
    >
      <Lightbulb size={13} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{t("proposal_ghost", { title, ...plain })}</span>
      {rest && <span className="shrink-0">{rest}</span>}
    </button>
  )
}
