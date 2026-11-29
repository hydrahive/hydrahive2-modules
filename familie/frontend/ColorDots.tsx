import { Check } from "lucide-react"
import { useTranslation } from "react-i18next"
import { colorLabel } from "./colors"

interface Props {
  value: string
  colors: string[]
  onChange: (c: string) => void
  label: string
  disabled?: boolean
}

/** Farbauswahl als runde Punkte. */
export function ColorDots({ value, colors, onChange, label, disabled }: Props) {
  const { t } = useTranslation("familie")
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
      {colors.map((c) => (
        <button
          key={c} type="button" aria-label={colorLabel(c, t)} aria-pressed={value === c} disabled={disabled} onClick={() => onChange(c)}
          className={`grid h-6 w-6 place-items-center rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 disabled:opacity-50 ${value === c ? "border-[#e8eef8]" : "border-transparent"}`}
          style={{ backgroundColor: c }}
        >
          {value === c && <Check size={12} strokeWidth={4} className="text-[#07121c]" />}
        </button>
      ))}
    </div>
  )
}
