import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { SongStart } from "./importStore"
import { StartChoices } from "./StartChoices"
import { StudioDialog } from "./StudioDialog"

/** Neuer Song neben dem offenen. Der Titel darf leer bleiben, dann heißt er wie die Vorlage. */
export function NewSongDialog({ onStart, onClose }: { onStart: (start: SongStart, title: string) => void; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const [title, setTitle] = useState("")
  return (
    <StudioDialog wide title={t("song_new")} onClose={onClose} footer={<CockpitButton onClick={onClose}>{t("cancel")}</CockpitButton>}>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs text-[#9aa7bc]">
          {t("song_new_title")}
          <input
            value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)}
            className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1.5 text-sm text-[#e8eef8]"
          />
        </label>
        <StartChoices busy={false} onStart={(start) => { onClose(); onStart(start, title.trim()) }} />
      </div>
    </StudioDialog>
  )
}
