import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { off } from "../rowStyle"
import type { Song } from "../../types"
import { currentMix, useMixes } from "./mixActions"

/** Öffnet das Feld der Mix-Stände und zeigt, welcher gerade eingestellt ist. */
export function MixesButton({ song, open, onOpen }: { song: Song; open: boolean; onOpen: (button: HTMLElement) => void }) {
  const { t } = useTranslation("tonstudio")
  const loaded = useMixes((s) => s.loaded)
  const now = useMemo(() => currentMix(song, loaded), [song, loaded])
  const name = now && (now.changed ? t("mixes_changed", { name: now.mix.name }) : now.mix.name)
  return (
    <button
      type="button" data-mixes aria-haspopup="dialog" aria-expanded={open} title={t("mixes_hint")} onClick={(e) => onOpen(e.currentTarget)}
      className={`flex h-6 min-w-0 max-w-64 shrink-0 items-center gap-1.5 self-center rounded-[4px] border px-2 text-xs font-bold ${off} ${open ? "ring-2 ring-[#69d7ff]" : ""}`}
    ><span className="shrink-0">{t("mixes")}</span>{name && <span className="truncate font-normal text-[#c8f2ff]">{name}</span>}</button>
  )
}
