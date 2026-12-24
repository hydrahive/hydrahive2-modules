import { useTranslation } from "react-i18next"
import { limiterOf, resetLimiter, setLimiter, switchLimiter } from "../../edit/dynamics"
import { DYNAMICS, LIMITER } from "../../edit/dynamicsModel"
import { Frame } from "../piano/ToolWindow"
import { useStudio } from "../store"
import type { FieldRange } from "./fxFields"
import { DialRow, FxSwitch, Line, ResetButton } from "./fxParts"
import { Reduction } from "./Reduction"

/** Limiter der Summe: Schalter, Obergrenze, Loslassen und die laufende Absenkung */
export function LimiterWindow({ strip, onClose }: { strip: { current: HTMLElement | null }; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const value = useStudio((s) => (s.song ? limiterOf(s.song) : LIMITER))
  const name = t("limiter")
  return (
    <Frame label={t("limiter_window")} title={<p className="min-w-0 truncate text-sm font-black text-[#e8eef8]">{t("limiter_window")}</p>} width={330} beside anchor={strip} onClose={onClose}>
      <div className="mb-1.5 flex items-center gap-1.5">
        <FxSwitch name={name} on={value.on} onSwitch={(on) => change("limiter_switch", (s) => switchLimiter(s, on))} />
        <ResetButton name={name} disabled={value === LIMITER} onClick={() => change("limiter_reset", resetLimiter)} />
      </div>
      <div className={value.on ? "" : "opacity-60"}>
        {(Object.entries(DYNAMICS.limiter) as ["ceiling_db" | "release_ms", FieldRange][]).map(([field, range]) => (
          <DialRow
            key={field} label={t(`fx_field_${field}`)} name={`${name}: ${t(`fx_field_${field}`)}`} field={field} range={range} value={value[field]}
            // Wie bei den Effekten: Wer daran dreht, will ihn hören.
            onChange={(next) => { if (next !== value[field]) change("limiter_value", (s) => setLimiter(s, { [field]: next, on: true }), `limiter ${field}`) }}
          />
        ))}
        <Line label={t("limiter_takes")}><Reduction label={t("limiter_reduction")} className="col-span-2 items-center gap-1.5 text-[11px] [&>:last-child]:w-14 [&>:last-child]:shrink-0" /></Line>
      </div>
      <p className="mt-2">{t("limiter_about")}</p>
    </Frame>
  )
}
