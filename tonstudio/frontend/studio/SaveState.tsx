import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { failureText } from "./failure"
import type { Rescued } from "./rescue"
import { RescueDialog } from "./RescueDialog"
import { useStudio } from "./store"
import { StudioDialog } from "./StudioDialog"

interface Props {
  /** Die Song-Liste hat sich geändert */
  onChanged: () => void
}

/** Speicherstand des offenen Songs. Hält das Speichern an, fragt ein Dialog, welcher Stand gelten soll. */
export function SaveState({ onChanged }: Props) {
  const { t } = useTranslation("tonstudio")
  const { song, status, error, rescued, flush } = useStudio()
  /** Song, für den die Entscheidung vertagt ist */
  const [later, setLater] = useState<string | null>(null)
  /** Notfall-Stand, für den sie vertagt ist */
  const [laterRescue, setLaterRescue] = useState<Rescued | null>(null)
  if (!song) return null
  const halted = status === "conflict" || status === "gone"
  const color = status === "saved" ? "text-emerald-300" : halted || status === "error" ? "text-rose-200" : "text-[#9aa7bc]"
  // Erst den Konflikt klären, dann den nächsten gefundenen Stand zeigen
  const found = halted ? undefined : rescued[0]
  return (
    <div className="flex min-h-8 min-w-0 items-center gap-2 text-xs">
      <span role="status" data-status={status} className={color}>
        {status === "saved" && <>✓ {t("save_saved")}</>}
        {status === "dirty" && t("save_dirty")}
        {status === "saving" && t("save_saving")}
        {status === "error" && t("save_error", { error: error || t("offline") })}
        {halted && t("save_halted")}
      </span>
      {status === "error" && <CockpitButton onClick={() => void flush()}>{t("save_retry")}</CockpitButton>}
      {halted && later === song.id && <CockpitButton tone="primary" onClick={() => setLater(null)}>{t("save_decide")}</CockpitButton>}
      {halted && later !== song.id && <HaltDialog gone={status === "gone"} onLater={() => setLater(song.id)} onChanged={onChanged} />}
      {found && laterRescue === found && <CockpitButton tone="primary" onClick={() => setLaterRescue(null)}>{t("rescue_button")}</CockpitButton>}
      {found && laterRescue !== found && (
        <RescueDialog found={found} changed={song.version !== found.song.version} more={rescued.length - 1} onLater={() => setLaterRescue(found)} onChanged={onChanged} />
      )}
    </div>
  )
}

function HaltDialog({ gone, onLater, onChanged }: { gone: boolean; onLater: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { song, discard, saveAsNew } = useStudio()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError("")
    try {
      await action()
      onChanged()
    } catch (e) {
      setError(failureText(e, i18n.language, t("offline")))
      setBusy(false)
    }
  }
  // Der Titel fasst 200 Zeichen
  const copy = t("copy_of", { title: [...(song?.title ?? "")].slice(0, 185).join("") })
  return (
    <StudioDialog
      title={gone ? t("gone_title") : t("conflict_title")}
      onClose={() => { if (!busy) onLater() }}
      footer={<CockpitButton disabled={busy} onClick={onLater}>{t("conflict_later")}</CockpitButton>}
    >
      <p className="text-sm text-[#e8eef8]">{gone ? t("gone_text") : t("conflict_text")}</p>
      <div className="mt-4 flex flex-col gap-2">
        <CockpitButton tone="primary" disabled={busy} onClick={() => run(() => saveAsNew(copy))}>{t("conflict_copy")}</CockpitButton>
        <CockpitButton tone="danger" disabled={busy} onClick={() => run(discard)}>{gone ? t("gone_discard") : t("conflict_reload")}</CockpitButton>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-rose-200">{error}</p>}
    </StudioDialog>
  )
}
