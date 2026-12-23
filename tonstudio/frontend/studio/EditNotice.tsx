import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { clearNotice, useEditNotice } from "./blockActions"
import { failureText } from "./failure"

/** Warum die letzte Änderung an Blöcken nicht ging. Verschwindet mit der nächsten Änderung. */
export function EditNotice() {
  const { t, i18n } = useTranslation("tonstudio")
  const { error, hint } = useEditNotice()
  if (error === null && hint === null) return null
  const color = error === null ? "border-[#69d7ff]/35 bg-[#69d7ff]/10 text-[#c8f2ff]" : "border-rose-500/30 bg-rose-500/10 text-rose-200"
  return (
    <div role="alert" className={`flex shrink-0 items-center gap-3 rounded-[4px] border px-3 py-2 text-sm ${color}`}>
      <span className="min-w-0 flex-1 break-words">
        {error === null ? t(`edit_hint_${hint}`) : failureText(error, i18n.language, t("offline"))}
      </span>
      <CockpitButton onClick={clearNotice}>{t("close")}</CockpitButton>
    </div>
  )
}
