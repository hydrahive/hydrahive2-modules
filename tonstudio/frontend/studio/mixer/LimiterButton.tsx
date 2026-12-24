import { useTranslation } from "react-i18next"
import { limiterOf } from "../../edit/dynamics"
import { off } from "../rowStyle"
import { useStudio } from "../store"
import { Reduction } from "./Reduction"

/** Am Zug der Summe: öffnet das Feld des Limiters und zeigt, wie viel er gerade wegnimmt. */
export function LimiterButton({ open, onOpen }: { open: boolean; onOpen: (button: HTMLElement) => void }) {
  const { t } = useTranslation("tonstudio")
  const on = useStudio((s) => (s.song ? limiterOf(s.song).on : false))
  const name = on ? t("limiter_open_on") : t("limiter_open_off")
  return (
    <span className="flex w-7 flex-col items-stretch gap-1 self-center">
      <button
        type="button" data-limiter={on} aria-haspopup="dialog" aria-expanded={open} aria-label={name} title={name} onClick={(e) => onOpen(e.currentTarget)}
        className={`h-7 rounded-[4px] border text-[10px] font-black ${on ? "border-[#69d7ff]/60 bg-[#69d7ff]/20 text-[#c8f2ff]" : off} ${open ? "ring-2 ring-[#69d7ff]" : ""}`}
      >LIM</button>
      {on && <Reduction label={t("limiter_reduction")} className="flex-col gap-0.5 text-[10px]" />}
    </span>
  )
}
