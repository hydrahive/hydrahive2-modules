import { Lightbulb } from "lucide-react"
import { useCallback, useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { useStudio } from "../store"
import { ProposalsWindow } from "./ProposalsWindow"
import { openCount, useProposals, watchProposals } from "./store"
import { closeProposals, openProposals, useProposalsWindow } from "./window"

/** Knopf in der Kopfzeile mit der Zahl der offenen Vorschläge. Solange es ihn gibt, bleibt die Liste aktuell. */
export function ProposalsButton() {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const count = useProposals(openCount)
  const button = useRef<HTMLButtonElement>(null)
  const open = useProposalsWindow((s) => s.open)
  useEffect(watchProposals, [])
  useEffect(() => closeProposals, [])
  const close = useCallback(() => {
    closeProposals()
    button.current?.focus()
  }, [])
  if (!song) return null
  const label = t("proposals_button", { count })
  return (
    <>
      <CockpitButton
        ref={button} data-proposals={count} className="flex items-center gap-1.5 px-2 tabular-nums" tone={open || count > 0 ? "primary" : "default"}
        aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={`${label}. ${t("proposals_hint")}`} onClick={open ? closeProposals : openProposals}
      ><Lightbulb size={14} aria-hidden />{count}</CockpitButton>
      {open && <ProposalsWindow song={song} anchor={button} onClose={close} />}
    </>
  )
}
