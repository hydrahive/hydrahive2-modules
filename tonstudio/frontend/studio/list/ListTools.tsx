import { ListFilter, ListPlus } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { EVENT_KINDS, type EventKind } from "../../edit/eventFields"
import { controllersIn, isFiltering, NO_FILTER, type KindFilter } from "../../edit/eventFilter"
import { LogicalWindow } from "../logical/LogicalWindow"
import type { Roll } from "../piano/roll"
import { PICK } from "../piano/ToolWindow"
import { addHere, chosenEvents, setFilter, useEventList } from "./listStore"
import { parsePitch, parseWhole, type ListLook } from "./listText"

/** Block, Filter und Knöpfe der Liste. `shown` von `all` Ereignissen sind zu sehen. */
export function ListTools({ roll, shown, all, chosen, look }: { roll: Roll; shown: number; all: number; chosen: number; look: ListLook }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { filter, only, follow, adding } = useEventList()
  const id = roll.part.pattern_id
  const name = roll.pattern.name || t("piano_unnamed"), track = roll.track.name || t("track_unnamed")
  const count = (n: number) => n.toLocaleString(i18n.language)
  const numbers = controllersIn(roll.pattern), wanted = /^cc\d+$/.test(filter.kind) ? Number(filter.kind.slice(2)) : null
  if (wanted !== null && !numbers.includes(wanted)) numbers.push(wanted)
  const isOnly = only?.patternId === id
  const pitch = (text: string) => parsePitch(text, look.drums, look.language)
  return (
    <div data-list-tools className="flex w-full min-w-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-1 text-xs text-[#9aa7bc]">
      <div className="mr-2 flex min-w-0 grow basis-20 items-center justify-end gap-2">
        <span title={`${track} · ${name}`} className="min-w-0 truncate"><span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: roll.color }} />{track} · <b className="text-[#e8eef8]">{name}</b></span>
        {roll.others > 0 && <span className="min-w-0 truncate text-[#fbbf24]" title={`${t("piano_shared", { count: roll.others })}. ${t("piano_shared_hint")}`}>{t("piano_shared", { count: roll.others })}</span>}
      </div>
      <span role="status" data-list-count className="shrink-0 tabular-nums text-[#c8f2ff]">{t("list_count", { shown: count(shown), all: count(all) })}{chosen > 0 && ` · ${t("list_chosen", { n: count(chosen) })}`}</span>
      <div role="group" aria-label={t("list_filter")} className="flex flex-wrap items-center gap-1.5">
        <select aria-label={t("list_kind")} title={t("list_kind")} value={filter.kind} onChange={(e) => setFilter({ kind: e.target.value as KindFilter })} className={`${PICK} max-w-44`}>
          <option value="all">{t("list_all")}</option>
          {EVENT_KINDS.map((kind) => <option key={kind} value={kind}>{t(`list_kinds_${kind}`)}</option>)}
          {numbers.map((n) => <option key={n} value={`cc${n}`}>{n} {look.controller(n)}</option>)}
        </select>
        <Bound hint={t("list_pitch_hint")} label={t("list_pitch_from")} value={filter.pitchFrom} parse={pitch} onChange={(pitchFrom) => setFilter({ pitchFrom })} />
        <Bound hint={t("list_pitch_hint")} label={t("list_pitch_to")} value={filter.pitchTo} parse={pitch} onChange={(pitchTo) => setFilter({ pitchTo })} />
        <Bound label={t("list_value_from")} value={filter.valueFrom} parse={parseWhole} onChange={(valueFrom) => setFilter({ valueFrom })} />
        <Bound label={t("list_value_to")} value={filter.valueTo} parse={parseWhole} onChange={(valueTo) => setFilter({ valueTo })} />
        <CockpitButton
          className="px-1.5 py-0.5" aria-pressed={isOnly} tone={isOnly ? "primary" : "default"} title={t("list_only_hint")} disabled={!isOnly && chosen === 0}
          onClick={() => useEventList.setState({ only: isOnly ? null : { patternId: id, events: chosenEvents(id) } })}
        >{t("list_only")}</CockpitButton>
        <CockpitButton className="px-1.5 py-1" disabled={!isFiltering(filter) && !isOnly} aria-label={t("list_clear")} title={t("list_clear")} onClick={() => useEventList.setState({ filter: NO_FILTER, only: null })}><ListFilter size={13} aria-hidden /></CockpitButton>
      </div>
      <label title={t("list_follow_hint")} className="flex items-center gap-1"><input type="checkbox" checked={follow} onChange={(e) => useEventList.setState({ follow: e.target.checked })} />{t("list_follow")}</label>
      <div role="group" aria-label={t("list_add")} className="flex items-center gap-1">
        <select aria-label={t("list_add_kind")} value={adding} onChange={(e) => useEventList.setState({ adding: e.target.value as EventKind })} className={PICK}>
          {EVENT_KINDS.map((kind) => <option key={kind} value={kind}>{t(`list_kind_${kind}`)}</option>)}
        </select>
        <CockpitButton
          className="px-1.5 py-1" aria-label={t("list_add")} title={t("list_add_hint")}
          onClick={() => { if (addHere(roll)) requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-event-list] [role=grid]")?.focus({ preventScroll: true })) }}
        ><ListPlus size={13} aria-hidden /></CockpitButton>
      </div>
      <LogicalWindow roll={roll} />
    </div>
  )
}

/** Eine Grenze des Filters. Sie wirkt beim Tippen, leer gilt keine. */
function Bound({ label, hint, value, parse, onChange }: { label: string; hint?: string; value: number | null; parse: (text: string) => number | null; onChange: (value: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const wrong = draft !== null && draft.trim() !== "" && parse(draft) === null
  return (
    <input
      aria-label={label} title={hint ? `${label}: ${hint}` : label} placeholder={label} value={draft ?? value ?? ""} aria-invalid={wrong || undefined} autoComplete="off" spellCheck={false}
      onChange={(e) => {
        const text = e.target.value, next = text.trim() === "" ? null : parse(text)
        setDraft(text)
        if (text.trim() === "" || next !== null) onChange(next)
      }}
      onBlur={() => setDraft(null)} className={`${PICK} w-16 placeholder:text-[10px] ${wrong ? "border-rose-400" : ""}`}
    />
  )
}
