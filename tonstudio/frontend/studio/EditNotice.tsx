import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { clearNotice, useEditNotice } from "./blockActions"
import { failureText } from "./failure"
import { freezeOrThaw } from "./trackActions"

/** Warum die letzte Änderung nicht ging. Schwebt, damit kein Block unter der Maus wegrutscht. Verschwindet mit der nächsten Änderung. */
export function EditNotice() {
  const { t, i18n } = useTranslation("tonstudio")
  const { error, hint, trackId } = useEditNotice()
  if (error === null && hint === null) return null
  const color = error === null ? "border-[#69d7ff]/60 text-[#c8f2ff]" : "border-rose-400/70 text-rose-200"
  return (
    <div role="alert" className={`fixed bottom-6 left-1/2 z-40 flex w-max max-w-[min(90vw,44rem)] -translate-x-1/2 items-center gap-3 rounded-[6px] border bg-[rgb(var(--hh-s-kopf,31_42_61))] px-3 py-2 text-sm shadow-xl shadow-black/50 ${color}`}>
      <span className="min-w-0 flex-1 break-words">
        {error === null ? t(`edit_hint_${hint}`) : failureText(error, i18n.language, t("offline"))}
      </span>
      {hint === "frozen" && trackId && <CockpitButton tone="primary" onClick={() => freezeOrThaw(trackId)}>{t("track_thaw")}</CockpitButton>}
      <CockpitButton onClick={clearNotice}>{t("close")}</CockpitButton>
    </div>
  )
}
