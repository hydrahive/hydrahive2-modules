import { ArrowUp, X } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ACTION_NAMES, TEST_NAMES, type ActionName, type TestName } from "../../edit/logicalRule"
import type { ListLook } from "../list/listText"
import { NOTE_VALUES } from "../piano/noteCommands"
import { pitchName } from "../piano/roll"
import { PICK } from "../piano/ToolWindow"
import { isTest, NEW_ACTION, NEW_TEST, parseSlot, readSlot, slotsOf, slotText, writeSlot, type Row, type Slot } from "./ruleForm"

const STEPS = Object.entries(NOTE_VALUES).flatMap(([name, ticks]) => [{ name, ticks, triplet: false }, { name, ticks: (ticks * 2) / 3, triplet: true }])
const TONES = Array.from({ length: 12 }, (_, i) => pitchName(60 + i).replace(/\d+$/, ""))
const icon = "rounded-[4px] p-1 hover:text-[#e8eef8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#69d7ff]"

interface Props<T extends Row> {
  row: T
  /** Name der Zeile für Vorleseprogramme */
  label: string
  look: ListLook
  onChange: (row: T) => void
  onRemove: () => void
  onUp?: () => void
}

/** Eine Bedingung oder Handlung: was, und mit welchen Werten */
export function RuleRow<T extends Row>({ row, label, look, onChange, onRemove, onUp }: Props<T>) {
  const { t } = useTranslation("tonstudio")
  const test = isTest(row)
  return (
    <div role="group" aria-label={label} data-rule-row className="flex w-full items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
      {test && (
        <select aria-label={t("logical_negate")} value={row.negate ? "not" : "is"} onChange={(e) => { const { negate: _, ...rest } = row; onChange((e.target.value === "not" ? { ...rest, negate: true } : rest) as T) }} className={PICK}>
          <option value="is">{t("logical_is")}</option><option value="not">{t("logical_not")}</option>
        </select>
      )}
      {test ? (
        <select aria-label={t("logical_test")} value={row.test} onChange={(e) => onChange({ ...NEW_TEST[e.target.value as TestName], ...(row.negate && { negate: true }) } as T)} className={PICK}>
          {TEST_NAMES.map((name) => <option key={name} value={name}>{t(`logical_test_${name}`)}</option>)}
        </select>
      ) : (
        <select aria-label={t("logical_action")} value={row.do} onChange={(e) => onChange(NEW_ACTION[e.target.value as ActionName] as T)} className={PICK}>
          {ACTION_NAMES.map((name) => <option key={name} value={name}>{t(`logical_do_${name}`)}</option>)}
        </select>
      )}
      {slotsOf(row).map((slot) => <SlotInput key={`${test ? row.test : row.do}-${slot.name}`} row={row} slot={slot} look={look} onChange={onChange} />)}
      </div>
      <span className="flex shrink-0">
        {onUp && <button type="button" aria-label={t("logical_up", { name: label })} title={t("logical_up", { name: label })} onClick={onUp} className={icon}><ArrowUp size={13} aria-hidden /></button>}
        <button type="button" aria-label={t("logical_remove", { name: label })} title={t("logical_remove", { name: label })} onClick={onRemove} className={icon}><X size={13} aria-hidden /></button>
      </span>
    </div>
  )
}

function SlotInput<T extends Row>({ row, slot, look, onChange }: { row: T; slot: Slot; look: ListLook; onChange: (row: T) => void }) {
  const { t } = useTranslation("tonstudio")
  const [draft, setDraft] = useState<string | null>(null)
  const label = t(`logical_slot_${slot.name}`), now = readSlot(row, slot.name)
  const set = (to: unknown): boolean => { const next = writeSlot(row, slot.name, to); if (next) onChange(next); return next !== null }
  if (slot.as === "flag") return <label className="flex items-center gap-1"><input type="checkbox" checked={now === true} onChange={(e) => set(e.target.checked)} />{label}</label>
  if (slot.as === "pick" || slot.as === "tone" || slot.as === "step") return (
    <select aria-label={label} title={label} value={String(now)} onChange={(e) => set(slot.as === "pick" ? e.target.value : Number(e.target.value))} className={PICK}>
      {slot.as === "tone" && TONES.map((name, i) => <option key={name} value={i}>{name}</option>)}
      {slot.as === "step" && STEPS.map((s) => <option key={s.ticks} value={s.ticks}>{s.name}{s.triplet && ` ${t("grid_triplet")}`}</option>)}
      {slot.as === "step" && !STEPS.some((s) => s.ticks === now) && <option value={String(now)}>{t("ticks_spoken", { count: Number(now) })}</option>}
      {slot.options?.map((x) => <option key={x} value={x}>{t(`logical_pick_${x}`)}</option>)}
    </select>
  )
  const read = (text: string) => { const value = parseSlot(row, slot, text, look); return value === undefined || !writeSlot(row, slot.name, value) ? undefined : value }
  const wrong = draft !== null && read(draft) === undefined
  return (
    <label className="flex items-center gap-1">{label}
      <input
        value={draft ?? slotText(row, slot, look)} placeholder={slot.empty ? "–" : undefined} aria-invalid={wrong || undefined} autoComplete="off" spellCheck={false}
        onChange={(e) => { const value = read(e.target.value); setDraft(e.target.value); if (value !== undefined) set(value) }}
        onBlur={() => setDraft(null)} className={`${PICK} w-16 ${wrong ? "border-rose-400" : ""}`}
      />
    </label>
  )
}
