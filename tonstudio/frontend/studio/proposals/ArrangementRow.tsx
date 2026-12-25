import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { placesOf, type ArrangementProposal } from "../../edit/arrangement"
import type { Section, Song } from "../../types"
import { soundingTick } from "../player"
import { SECTION_COLORS } from "../timeline/draw"
import { arrangementFacts, minutes } from "./arrangementFacts"
import { listen } from "./listen"

const LOOK_MS = 100

/** Namen und Farben der Abschnitte in neuer Reihenfolge. Die Art steht nicht im Vorschlag, sie kommt aus dem Song. */
export function useOrder({ sections, order }: ArrangementProposal, now: readonly Section[]) {
  const { t } = useTranslation("tonstudio")
  const kinds = new Map(now.map((s) => [s.id, s.kind]))
  const names = new Map(sections.map((s) => [s.id, s.name]))
  const label = (id: string) => {
    const kind = kinds.get(id) ?? "other"
    return names.get(id) || t(`kind_${kind}`)
  }
  return { label, entries: order.map((id) => ({ name: label(id), color: SECTION_COLORS[kinds.get(id) ?? "other"] })) }
}

/** Welcher Abschnitt gerade klingt, -1: keiner */
function useSounding(item: ArrangementProposal, heard: boolean): number {
  const [at, setAt] = useState(-1)
  useEffect(() => {
    if (!heard) return setAt(-1)
    const { starts } = placesOf(item)
    const look = () => setAt(starts.findLastIndex((start) => start <= soundingTick() + 1))
    const timer = setInterval(look, LOOK_MS)
    return () => clearInterval(timer)
  }, [item, heard])
  return at
}

/** Vorgeschlagener Ablauf: die Abschnitte der Reihe nach zum Anhören, dazu Länge und was wegfällt. `problem`: Er passt nicht mehr zum Song. */
export function ArrangementOrder({ song, item, heard, problem }: { song: Song; item: ArrangementProposal; heard: boolean; problem: boolean }) {
  const { t } = useTranslation("tonstudio")
  const { entries, label } = useOrder(item, song.sections)
  const sounding = useSounding(item, heard)
  const facts = useMemo(() => (problem ? null : arrangementFacts(song, item)), [song, item, problem])
  const plain = { interpolation: { escapeValue: false } }
  return (
    <>
      <ol aria-label={t("proposal_order")} className="flex max-h-28 flex-wrap gap-1 overflow-y-auto py-0.5">
        {entries.map(({ name, color }, i) => (
          <li key={i} className="flex min-w-0">
            <button
              type="button" data-entry={i} data-sounding={sounding === i || undefined} aria-current={sounding === i || undefined} aria-disabled={problem}
              aria-label={t("proposal_order_listen", { name, number: i + 1, ...plain })} title={t("proposal_order_listen", { name, number: i + 1, ...plain })}
              onClick={() => { if (!problem) void listen(item.id, i) }} style={{ borderLeftColor: color, backgroundColor: `${color}30` }}
              className={`h-6 max-w-40 truncate rounded-[4px] border border-l-4 px-1.5 text-[11px] text-[#e8eef8] outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff] aria-disabled:opacity-40 ${sounding === i ? "border-[#e8eef8]" : "border-white/10 hover:border-white/30"}`}
            >{name}</button>
          </li>
        ))}
      </ol>
      {facts && <p className="text-[11px] text-[#e8eef8]">{t("proposal_order_length", { after: minutes(facts.after), before: minutes(facts.before) })}</p>}
      {facts && facts.dropped.length > 0 && (
        <p className="break-words text-[11px] text-amber-200">{t("proposal_order_dropped", { names: facts.dropped.map((s) => label(s.id)).join(", "), ...plain })}</p>
      )}
    </>
  )
}
