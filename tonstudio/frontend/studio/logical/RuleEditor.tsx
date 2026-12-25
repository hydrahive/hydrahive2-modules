import { Plus } from "lucide-react"
import { useRef } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { MATCHES, MAX_ACTIONS, MAX_CONDITIONS, MAX_GROUPS, type Group, type Match, type RuleBody } from "../../edit/logicalRule"
import type { ListLook } from "../list/listText"
import { PICK } from "../piano/ToolWindow"
import { NEW_ACTION, NEW_TEST } from "./ruleForm"
import { RuleRow } from "./RuleRow"

const put = <T,>(list: readonly T[], i: number, x: T): T[] => list.map((old, k) => (k === i ? x : old))
const without = <T,>(list: readonly T[], i: number): T[] => list.filter((_, k) => k !== i)
const small = "px-1.5 py-0.5"

/** „Wenn … dann …“: Gruppen von Bedingungen und die Handlungen der Reihe nach */
export function RuleEditor({ rule: { match, groups, actions }, look, onChange }: { rule: RuleBody; look: ListLook; onChange: (change: Partial<RuleBody>) => void }) {
  const { t } = useTranslation("tonstudio")
  const box = useRef<HTMLDivElement>(null)
  /** Ohne Maus: Nach dem Hinzufügen geht es in der neuen Zeile weiter, nach dem Entfernen am Knopf zum Hinzufügen. */
  const focus = (selector: string) => requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(selector)?.focus())
  const setGroup = (i: number, change: Partial<Group>) => onChange({ groups: put(groups, i, { ...groups[i], ...change }) })
  const matchPick = (label: string, value: Match, set: (m: Match) => void) => (
    <select aria-label={label} title={label} value={value} onChange={(e) => set(e.target.value as Match)} className={PICK}>
      {MATCHES.map((m) => <option key={m} value={m}>{t(`logical_match_${m}`)}</option>)}
    </select>
  )
  return (
    <div ref={box} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[#e8eef8]">{t("logical_if")}</b>
        {groups.length > 1 && matchPick(t("logical_between"), match, (m) => onChange({ match: m }))}
        {groups.length === 0 && <span>{t("logical_everything")}</span>}
      </div>
      {groups.map((g, i) => (
        <div key={i} role="group" aria-label={t("logical_group", { n: i + 1 })} data-rule-group={i} className="flex flex-col gap-1 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] p-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span>{t("logical_group", { n: i + 1 })}</span>
            {g.conditions.length > 1 && matchPick(t("logical_within", { n: i + 1 }), g.match, (m) => setGroup(i, { match: m }))}
            <span className="ml-auto flex gap-1">
              <CockpitButton data-add className={small} disabled={g.conditions.length >= MAX_CONDITIONS} onClick={() => { setGroup(i, { conditions: [...g.conditions, NEW_TEST.range] }); focus(`[data-rule-group="${i}"] [data-rule-row]:last-of-type select`) }}><Plus size={11} aria-hidden className="mr-0.5 inline" />{t("logical_add_test")}</CockpitButton>
              <CockpitButton className={small} aria-label={t("logical_remove", { name: t("logical_group", { n: i + 1 }) })} onClick={() => { onChange({ groups: without(groups, i) }); focus("[data-add-group]") }}>{t("logical_drop_group")}</CockpitButton>
            </span>
          </div>
          {g.conditions.length === 0 && <span>{t("logical_everything")}</span>}
          {g.conditions.map((c, k) => (
            <RuleRow
              key={k} row={c} label={t("logical_test_nr", { n: k + 1, group: i + 1 })} look={look} onChange={(next) => setGroup(i, { conditions: put(g.conditions, k, next) })}
              onRemove={() => { setGroup(i, { conditions: without(g.conditions, k) }); focus(`[data-rule-group="${i}"] [data-add]`) }}
            />
          ))}
        </div>
      ))}
      <CockpitButton data-add-group className={`self-start ${small}`} disabled={groups.length >= MAX_GROUPS} onClick={() => { onChange({ groups: [...groups, { match: "all", conditions: [NEW_TEST.range] }] }); focus(`[data-rule-group="${groups.length}"] [data-rule-row] select`) }}><Plus size={11} aria-hidden className="mr-0.5 inline" />{t("logical_add_group")}</CockpitButton>
      <b className="mt-1 text-[#e8eef8]">{t("logical_then")}</b>
      <div data-rule-actions className="flex flex-col gap-1">
        {actions.map((a, i) => (
          <RuleRow
            key={i} row={a} label={t("logical_action_nr", { n: i + 1 })} look={look} onChange={(next) => onChange({ actions: put(actions, i, next) })}
            onUp={i > 0 ? () => { onChange({ actions: put(put(actions, i, actions[i - 1]), i - 1, a) }); focus(`[data-rule-actions] [data-rule-row]:nth-of-type(${i}) select`) } : undefined}
            onRemove={() => { onChange({ actions: actions.length > 1 ? without(actions, i) : [NEW_ACTION.select] }); focus("[data-add-action]") }}
          />
        ))}
      </div>
      <CockpitButton data-add-action className={`self-start ${small}`} disabled={actions.length >= MAX_ACTIONS} onClick={() => { onChange({ actions: [...actions, NEW_ACTION.add] }); focus("[data-rule-actions] [data-rule-row]:last-of-type select") }}><Plus size={11} aria-hidden className="mr-0.5 inline" />{t("logical_add_action")}</CockpitButton>
    </div>
  )
}
