import { SlidersHorizontal } from "lucide-react"
import { memo } from "react"
import { useTranslation } from "react-i18next"
import { returnOf, type SendName } from "../../edit/effectModel"
import { setReturn } from "../../edit/effects"
import { off } from "../rowStyle"
import { useStudio } from "../store"
import { Fader } from "./Fader"
import { RETURN_COLORS } from "./returnColors"
import { fieldText } from "./fxFields"

/** Schmaler Zug für Hall oder Echo des Songs: Pegel des Rückwegs und der Knopf zu den Werten */
export const ReturnStrip = memo(function ReturnStrip({ send, open, onOpen }: { send: SendName; open: boolean; onOpen: (send: SendName, button: HTMLElement) => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const gain = useStudio((s) => returnOf(s.song?.returns, send).gain_db)
  const name = t(`fx_${send}`)
  const text = fieldText("gain_db", gain, i18n.language, t("gain_off"))
  return (
    <div role="group" aria-label={name} data-return={send} className="flex w-16 shrink-0 flex-col items-center gap-1 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-kopf,31_42_61))] px-1.5 pb-1.5">
      <span aria-hidden className="h-1 w-full rounded-b-[4px]" style={{ backgroundColor: RETURN_COLORS[send] }} />
      <button
        type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={t("fx_return_open", { name })} title={t("fx_return_open", { name })} onClick={(e) => onOpen(send, e.currentTarget)}
        className={`grid h-6 w-full shrink-0 place-items-center rounded-[4px] border ${off} ${open ? "ring-2 ring-[#69d7ff]" : ""}`}
      ><SlidersHorizontal size={13} aria-hidden /></button>
      <div className="flex min-h-[64px] flex-1">
        <Fader
          label={t("fx_return_gain", { name })} value={gain} spoken={text} hint={t("mixer_fader_hint")}
          onChange={(db) => change("fx_return_value", (s) => setReturn(s, send, { gain_db: Math.round(db * 10) / 10 }), `fx_return ${send} gain_db`)}
        />
      </div>
      <span className="whitespace-nowrap text-[11px] tabular-nums text-[#e8eef8]">{text}</span>
      <b className="w-full truncate text-center text-xs text-[#e8eef8]" title={name}>{name}</b>
    </div>
  )
})
