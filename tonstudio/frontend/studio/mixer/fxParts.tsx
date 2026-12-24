// Bausteine für das Effektfeld und die Fenster von Hall und Echo.
import { RotateCcw } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import type { EffectName, SendName } from "../../edit/effectModel"
import { PICK } from "../piano/ToolWindow"
import { Slider } from "../Slider"
import { dialOf, fieldText, type FieldName, type FieldRange } from "./fxFields"
import { presetIds } from "./fxPresets"

/** Zeile mit Beschriftung, Regler oder Auswahl und Wert */
export const Line = ({ label, badge, children }: { label: string; badge?: ReactNode; children: ReactNode }) => (
  <div className="grid min-h-6 grid-cols-[5.25rem_minmax(0,1fr)_3.5rem] items-center gap-1.5"><span className="flex min-w-0 items-center gap-1"><span aria-hidden className="truncate" title={label}>{label}</span>{badge}</span>{children}</div>
)

interface DialProps {
  /** Beschriftung in der Zeile */
  label: string
  /** Voller Name für Vorleser: Effekt, Band und Wert */
  name: string
  field: FieldName
  range: FieldRange
  value: number
  /** Text für einen Pegel, der ganz abschaltet */
  off?: string
  /** Zeichen hinter der Beschriftung */
  badge?: ReactNode
  onChange: (value: number) => void
}
export function DialRow({ label, name, field, range, value, off, badge, onChange }: DialProps) {
  const { t, i18n } = useTranslation("tonstudio")
  const dial = dialOf(field, range)
  const text = fieldText(field, value, i18n.language, off)
  return (
    <Line label={label} badge={badge}>
      <Slider
        label={name} value={dial.place(value)} min={dial.min} max={dial.max} step={dial.step} reset={dial.place(range[2])} spoken={text} hint={t("fx_dial_hint")}
        className="w-full min-w-0" onChange={(place) => onChange(dial.value(place))}
      />
      <span aria-hidden className="text-right text-[11px] tabular-nums text-[#e8eef8]">{text}</span>
    </Line>
  )
}

/** Überschrift einer Karte, die zugleich ihr Schalter ist */
export function FxSwitch({ name, on, onSwitch }: { name: string; on: boolean; onSwitch: (on: boolean) => void }) {
  const { t } = useTranslation("tonstudio")
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={name} title={on ? t("fx_switch_off", { name }) : t("fx_switch_on", { name })} onClick={() => onSwitch(!on)}
      className="flex min-h-6 min-w-0 flex-1 items-center gap-2 rounded-[4px] text-left font-black text-[#e8eef8] outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]"
    >
      <span aria-hidden className={`flex h-4 w-7 shrink-0 items-center rounded-full border px-0.5 ${on ? "justify-end border-[#69d7ff] bg-[#69d7ff]/40" : "border-[#9aa7bc]/60"}`}>
        <span className={`h-2.5 w-2.5 rounded-full ${on ? "bg-white" : "bg-[#9aa7bc]"}`} />
      </span>
      <span className="truncate">{name}</span>
    </button>
  )
}

/** Auswahl der Voreinstellung. `value`: eingestellte, leer bei eigenen Werten */
export function PresetPick({ of, name, value, className = "", onPick }: { of: EffectName | SendName; name: string; value: string; className?: string; onPick: (id: string) => void }) {
  const { t } = useTranslation("tonstudio")
  return (
    <select data-preset={of} aria-label={t("fx_preset_pick", { name })} title={t("fx_preset_pick", { name })} value={value} onChange={(e) => onPick(e.target.value)} className={`${PICK} ${className}`}>
      <option value="" disabled>{t("fx_preset_own")}</option>
      {presetIds(of).map((id) => <option key={id} value={id}>{t(`fx_preset_${of}_${id}`)}</option>)}
    </select>
  )
}

/** Gesperrt nur für die Bedienung, nicht für den Browser: Sonst verlöre der Knopf nach dem Klick den Fokus, und Entf träfe die Blöcke im Song. */
export function ResetButton({ name, disabled, onClick }: { name: string; disabled: boolean; onClick: () => void }) {
  const { t } = useTranslation("tonstudio")
  return (
    <button
      type="button" data-reset aria-label={t("fx_reset", { name })} title={t("fx_reset", { name })} aria-disabled={disabled} onClick={() => { if (!disabled) onClick() }}
      className="shrink-0 rounded-[4px] p-1 text-[#9aa7bc] outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-[#69d7ff] aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:text-[#9aa7bc]"
    ><RotateCcw size={13} aria-hidden /></button>
  )
}
