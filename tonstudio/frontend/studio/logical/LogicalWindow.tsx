import { WandSparkles } from "lucide-react"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { ListLook } from "../list/listText"
import { useListLook } from "../list/useListLook"
import type { Roll } from "../piano/roll"
import { ToolWindow } from "../piano/ToolWindow"
import { openWindow, useToolWindow } from "../piano/toolWindows"
import { applyRule, editDraft, SCOPES, useLogical } from "./logicalStore"
import { firstChanges, totalsOf } from "./previewText"
import { RuleEditor } from "./RuleEditor"
import { RulePick, RuleShelf } from "./RuleShelf"
import { usePreview } from "./usePreview"

/** So viele Änderungen zeigt die Vorschau in Worten */
const SHOWN = 12

/** Knopf und Fenster „Logical“ */
export function LogicalWindow({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const open = useToolWindow((s) => s.open === "logical")
  return (
    <ToolWindow label={t("logical")} hint={t("logical_hint")} icon={<WandSparkles size={13} aria-hidden />} named open={open} onOpen={(on) => openWindow(on ? "logical" : null)} title={<b className="text-[#e8eef8]">{t("logical")}</b>} width={940} ownKeys>
      <Panel roll={roll} />
    </ToolWindow>
  )
}

function Panel({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const { scope, draft } = useLogical()
  const look = useListLook(roll), { outcome, shared, waiting } = usePreview(roll, draft, scope)
  return (
    <div data-logical className="grid grid-cols-[minmax(0,1fr)_19rem] gap-x-4">
      <div className="flex min-w-0 flex-col gap-2">
        <RulePick />
        <RuleEditor rule={draft} look={look} onChange={editDraft} />
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <label className="flex items-center gap-2">{t("logical_scope")}
          <select value={scope} onChange={(e) => useLogical.setState({ scope: e.target.value as typeof scope })} className="min-w-0 grow rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-0.5 text-[#e8eef8]">
            {SCOPES.map((s) => <option key={s} value={s}>{t(`logical_scope_${s}`)}</option>)}
          </select>
        </label>
        {shared > 0 && <p data-rule-shared title={t("piano_shared_hint")} className="text-[#fbbf24]">{scope === "track" ? t("logical_shared", { count: shared }) : t("piano_shared", { count: shared })}</p>}
        <Preview outcome={outcome} look={look} waiting={waiting} />
        <CockpitButton tone="primary" disabled={waiting || outcome.every((x) => x.result.hits.length === 0)} onClick={() => applyRule(roll, draft, draft.name.trim() || t("logical_untitled"))}>{t("logical_apply")}</CockpitButton>
        <RuleShelf />
      </div>
    </div>
  )
}

function Preview({ outcome, look, waiting }: { outcome: Parameters<typeof totalsOf>[0]; look: ListLook; waiting: boolean }) {
  const { t, i18n } = useTranslation("tonstudio")
  const sum = useMemo(() => totalsOf(outcome), [outcome]), first = useMemo(() => firstChanges(outcome, look, SHOWN), [outcome, look])
  const n = (value: number) => value.toLocaleString(i18n.language)
  const parts = [
    sum.changed > 0 && t("logical_sum_changed", { count: sum.changed, n: n(sum.changed) }), sum.deleted > 0 && t("logical_sum_deleted", { count: sum.deleted, n: n(sum.deleted) }),
    sum.added > 0 && t("logical_sum_added", { count: sum.added, n: n(sum.added) }), sum.merged > 0 && t("logical_sum_merged", { count: sum.merged, n: n(sum.merged) }),
  ].filter(Boolean)
  const rest = sum.changed + sum.deleted + sum.added + sum.merged - first.length
  return (
    <div role="group" aria-label={t("logical_preview")} aria-busy={waiting} className={waiting ? "opacity-60" : ""}>
      <p role="status" data-rule-hits={sum.hits} className="font-bold tabular-nums text-[#c8f2ff]">{t("logical_hits", { count: sum.hits, hits: n(sum.hits), all: n(sum.all) })}{parts.length > 0 && ` · ${parts.join(" · ")}`}</p>
      {/* Feste Höhe: Das Fenster hängt über seinem Knopf und spränge sonst bei jeder Änderung. */}
      <div tabIndex={0} role="group" aria-label={t("logical_changes")} className="mt-1 h-32 overflow-y-auto rounded-[4px] bg-[rgb(var(--hh-s-tief,13_20_32))] p-1.5 tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]">
        {first.length === 0 && <p>{sum.hits === 0 ? t("logical_no_hits") : t("logical_only_select")}</p>}
        <ul data-rule-changes>
          {first.map((c, i) => (
            <li key={i}><span className="text-[#e8eef8]">{c.what}</span>: {c.how === "changed" ? c.parts.map((p) => `${t(`list_col_${p.column}`)} ${p.before || "–"} → ${p.after || "–"}`).join(", ") : t(`logical_how_${c.how}`)}</li>
          ))}
        </ul>
        {rest > 0 && <p>{t("logical_more", { n: n(rest) })}</p>}
      </div>
    </div>
  )
}
