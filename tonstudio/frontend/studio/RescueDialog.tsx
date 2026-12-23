import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Rescued } from "./rescue"
import { useStudio } from "./store"
import { StudioDialog } from "./StudioDialog"

interface Props {
  found: Rescued
  /** Der Song auf dem Server ist inzwischen ein anderer als der, auf dem der Stand beruht. */
  changed: boolean
  /** So viele Stände kommen noch danach */
  more: number
  onLater: () => void
  onChanged: () => void
}

/** Beim Öffnen lag noch ein nicht gespeicherter Stand im Browser: übernehmen oder verwerfen? */
export function RescueDialog({ found, changed, more, onLater, onChanged }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const takeRescued = useStudio((s) => s.takeRescued)
  const dropRescued = useStudio((s) => s.dropRescued)
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)

  async function take() {
    setBusy(true)
    setBlocked(false)
    const taken = await takeRescued()
    setBusy(false)
    setBlocked(!taken)
    if (taken) onChanged()
  }
  const time = new Date(found.at).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "medium" })
  return (
    <StudioDialog
      title={t("rescue_title")}
      onClose={() => { if (!busy) onLater() }}
      footer={<CockpitButton disabled={busy} onClick={onLater}>{t("conflict_later")}</CockpitButton>}
    >
      <p className="text-sm text-[#e8eef8]">{t("rescue_text", { title: found.song.title, time })}</p>
      {changed && <p className="mt-2 text-sm text-amber-200">{t("rescue_changed")}</p>}
      {/* Ohne HTTPS erkennt das Studio offene Fenster nicht. */}
      {!navigator.locks && <p className="mt-2 text-sm text-amber-200">{t("rescue_window")}</p>}
      {more > 0 && <p className="mt-2 text-sm text-[#9aa7bc]">{t("rescue_more", { count: more })}</p>}
      <div className="mt-4 flex flex-col gap-2">
        <CockpitButton tone="primary" disabled={busy} onClick={take}>{t("rescue_take")}</CockpitButton>
        <CockpitButton tone="danger" disabled={busy} onClick={dropRescued}>{t("rescue_drop")}</CockpitButton>
      </div>
      {blocked && <p role="alert" className="mt-3 text-sm text-rose-200">{t("rescue_blocked")}</p>}
    </StudioDialog>
  )
}
