import { Redo2, Undo2 } from "lucide-react"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { RULE_STEP } from "./history"
import { useStudio } from "./store"

/** Textfelder haben ihr eigenes Rückgängig, ein offener Dialog verdeckt den Song. */
function keysAreTaken(target: EventTarget | null): boolean {
  if (document.querySelector("[aria-modal='true']")) return true
  return target instanceof Element && target.closest("input:not([type=range]):not([type=checkbox]), textarea, [contenteditable=true]") !== null
}

/** Rückgängig und Wiederholen, auch mit Strg+Z, Strg+Umschalt+Z und Strg+Y. Der Tooltip nennt den Schritt. */
export function UndoButtons() {
  const { t } = useTranslation("tonstudio")
  const undo = useStudio((s) => s.undo)
  const redo = useStudio((s) => s.redo)
  const undoStep = useStudio((s) => s.past.at(-1)?.label)
  const redoStep = useStudio((s) => s.future.at(-1)?.label)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return
      const letter = e.key.toLowerCase()       // `code` wäre falsch: Z und Y sind auf deutschen Tastaturen vertauscht
      if ((letter !== "z" && letter !== "y") || keysAreTaken(e.target)) return
      e.preventDefault()
      if (letter === "y" || e.shiftKey) redo()
      else undo()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [undo, redo])

  const named = (name: string, label?: string) => (label ? `${name}: ${label.startsWith(RULE_STEP) ? label.slice(RULE_STEP.length) : t(`step_${label}`)}` : name)
  const undoName = named(t("undo"), undoStep)
  const redoName = named(t("redo"), redoStep)
  return (
    <div role="group" data-undo aria-label={t("undo_group")} className="flex gap-1">
      <CockpitButton disabled={!undoStep} aria-label={undoName} title={`${undoName} (${t("undo_keys")})`} onClick={undo}><Undo2 size={14} aria-hidden /></CockpitButton>
      <CockpitButton disabled={!redoStep} aria-label={redoName} title={`${redoName} (${t("redo_keys")})`} onClick={redo}><Redo2 size={14} aria-hidden /></CockpitButton>
    </div>
  )
}
