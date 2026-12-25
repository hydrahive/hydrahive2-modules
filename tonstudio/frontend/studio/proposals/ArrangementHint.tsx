import { Lightbulb } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { ArrangementProposal } from "../../edit/arrangement"
import type { Section } from "../../types"
import { useOrder } from "./ArrangementRow"
import { useArrangements } from "./useGhosts"
import { showProposal } from "./window"

/** Vorgeschlagener Ablauf blass unter dem Songablauf. Ein Klick zeigt ihn im Fenster. Bei mehreren steht hier der neueste. */
export function ArrangementHint({ sections }: { sections: readonly Section[] }) {
  const [newest, ...others] = useArrangements()
  return newest ? <Hint item={newest} more={others.length} sections={sections} /> : null
}

function Hint({ item, more, sections }: { item: ArrangementProposal; more: number; sections: readonly Section[] }) {
  const { t } = useTranslation("tonstudio")
  const { entries } = useOrder(item, sections)
  const plain = { interpolation: { escapeValue: false } }
  const { title } = item
  const open = t("proposal_order_open", { title, ...plain })
  const rest = more > 0 ? t("proposal_order_more", { count: more }) : ""
  return (
    <button
      type="button" data-arrangement-hint={item.id} aria-label={rest ? `${open}, ${rest}` : open} title={open}
      onClick={() => showProposal(item.id)}
      className="flex shrink-0 items-center gap-2 rounded-[6px] border border-dashed border-[rgb(var(--hh-s-rand-hover,70_97_127))] px-3 py-1 text-left text-xs text-[#9aa7bc] outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
    >
      <Lightbulb size={14} aria-hidden className="shrink-0" />
      <span className="max-w-72 shrink-0 truncate">{t("proposal_ghost", { title, ...plain })}</span>
      <span aria-hidden className="flex min-w-0 flex-1 gap-1 overflow-hidden opacity-60">
        {entries.map(({ name, color }, i) => (
          <span key={i} style={{ borderLeftColor: color, backgroundColor: `${color}30` }} className="max-w-32 shrink-0 truncate rounded-[4px] border border-dashed border-l-4 border-white/20 px-1.5 text-[#e8eef8]">{name}</span>
        ))}
      </span>
      {rest && <span className="shrink-0">{rest}</span>}
    </button>
  )
}
