import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { LOGICAL_PRESETS, PRESET_IDS, type PresetId } from "../../edit/logicalPresets"
import { MAX_RULE_NAME, MAX_RULES, type Rule } from "../../edit/logicalRule"
import { PICK } from "../piano/ToolWindow"
import { useStudio } from "../store"
import { editDraft, NEW_RULE, useLogical } from "./logicalStore"
import { BROKEN_RULES, deleteRule, fitsIn, loadRules, saveRule, useRules } from "./rulesStore"

const isPreset = (id: string): id is PresetId => (PRESET_IDS as readonly string[]).includes(id)

/** Auswahl der Regel: neu, mitgeliefert oder eigene */
export function RulePick() {
  const { t } = useTranslation("tonstudio")
  const rules = useRules((s) => s.rules), source = useLogical((s) => s.source)
  const projectId = useStudio((s) => s.projectId)
  useEffect(() => { if (projectId) void loadRules(projectId) }, [projectId])
  function pick(id: string) {
    const own = rules.find((r) => r.id === id)
    if (own) { const { id: _, ...body } = own; useLogical.setState({ source: id, draft: body }) }
    else useLogical.setState(isPreset(id) ? { source: id, draft: { ...LOGICAL_PRESETS[id], name: t(`logical_preset_${id}`) } } : { source: "", draft: NEW_RULE })
  }
  return (
    <select aria-label={t("logical_rule")} value={isPreset(source) || rules.some((r) => r.id === source) ? source : ""} onChange={(e) => pick(e.target.value)} className={`${PICK} w-full`}>
      <option value="">{t("logical_new")}</option>
      <optgroup label={t("logical_presets")}>{PRESET_IDS.map((id) => <option key={id} value={id}>{t(`logical_preset_${id}`)}</option>)}</optgroup>
      {rules.length > 0 && <optgroup label={t("logical_own")}>{rules.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>}
    </select>
  )
}

/** Speichern, überschreiben, umbenennen, löschen */
export function RuleShelf() {
  const { t } = useTranslation("tonstudio")
  const { rules, status, error } = useRules(), { source, draft } = useLogical()
  const projectId = useStudio((s) => s.projectId)
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState("")
  const name = useRef<HTMLInputElement>(null)
  const own = rules.find((r) => r.id === source), nameless = draft.name.trim() === "", busy = status !== "ready"
  const large = !fitsIn(rules, draft), full = rules.length >= MAX_RULES || large
  const overwriteTooLarge = own !== undefined && !fitsIn(rules.filter((r) => r !== own), draft)
  useEffect(() => { setAsking(false); setDone("") }, [source])

  async function run(job: Promise<Rule | null>, text: (rule: Rule) => string) {
    setDone("")
    const saved = await job
    if (!saved) return
    useLogical.setState({ source: saved.id })
    editDraft({ name: saved.name })
    // Die neue Quelle räumt die Meldung sonst gleich wieder weg.
    requestAnimationFrame(() => setDone(text(saved)))
  }
  async function remove() {
    if (!own) return
    setAsking(false)
    name.current?.focus()
    // Die Regel bleibt im Fenster stehen: Wer sich vertan hat, speichert sie noch einmal.
    if (await deleteRule(own.id)) { useLogical.setState({ source: "" }); requestAnimationFrame(() => setDone(t("logical_deleted", { name: own.name }))) }
  }
  return (
    <div role="group" aria-label={t("logical_shelf")} data-rule-shelf className="flex flex-col gap-1.5">
      <label className="flex items-center gap-2">{t("logical_name")}
        <input ref={name} value={draft.name} maxLength={MAX_RULE_NAME} autoComplete="off" onChange={(e) => editDraft({ name: e.target.value })} className={`${PICK} grow`} />
      </label>
      <div className="flex flex-wrap gap-1">
        <CockpitButton className="px-1.5 py-0.5" disabled={busy || nameless || full} onClick={() => void run(saveRule(draft), (r) => t("logical_saved", { name: r.name }))}>{t("logical_save_new")}</CockpitButton>
        {own && <>
          <CockpitButton className="px-1.5 py-0.5" title={t("logical_overwrite_hint", { name: own.name })} disabled={busy || nameless || overwriteTooLarge} onClick={() => void run(saveRule(draft, own.id), (r) => t("logical_saved", { name: r.name }))}>{t("logical_overwrite")}</CockpitButton>
          <CockpitButton
            className="px-1.5 py-0.5" title={t("logical_rename_hint")} disabled={busy || nameless || draft.name.trim() === own.name}
            onClick={() => void run(saveRule({ name: draft.name, match: own.match, groups: own.groups, actions: own.actions }, own.id), (r) => t("logical_renamed", { name: r.name }))}
          >{t("logical_rename")}</CockpitButton>
          <CockpitButton className="px-1.5 py-0.5" aria-expanded={asking} disabled={busy} onClick={() => setAsking(!asking)}>{t("logical_delete")}</CockpitButton>
        </>}
      </div>
      {own && asking && <Ask name={own.name} onYes={() => void remove()} onNo={() => { setAsking(false); name.current?.focus() }} />}
      {(full || overwriteTooLarge) && !busy && <p className="text-[#fbbf24]">{rules.length >= MAX_RULES ? t("logical_full") : t("logical_large")}</p>}
      <p role="status" className="min-h-4 text-[#c8f2ff]">{done}</p>
      {error !== null && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-rose-200">
          <span className="min-w-0 flex-1">{error === BROKEN_RULES ? t("logical_broken") : error}</span>
          {status === "failed" && <CockpitButton className="px-1.5 py-0.5" onClick={() => { name.current?.focus(); void loadRules(projectId) }}>{t("logical_reload")}</CockpitButton>}
        </div>
      )}
    </div>
  )
}

function Ask({ name, onYes, onNo }: { name: string; onYes: () => void; onNo: () => void }) {
  const { t } = useTranslation("tonstudio")
  const no = useRef<HTMLButtonElement>(null)
  useEffect(() => no.current?.focus(), [])
  return (
    <div role="group" aria-label={t("logical_delete_ask", { name })} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onNo() } }} className="flex flex-wrap items-center justify-end gap-1.5">
      <span className="min-w-0 flex-1 text-[#e8eef8]">{t("logical_delete_ask", { name })}</span>
      <CockpitButton ref={no} className="px-1.5 py-0.5" onClick={onNo}>{t("export_delete_no")}</CockpitButton>
      <CockpitButton tone="danger" className="px-1.5 py-0.5" onClick={onYes}>{t("export_delete_yes")}</CockpitButton>
    </div>
  )
}
