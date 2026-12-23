import { CLICK_PAUSE_MS, grab } from "./history"

const RESET_CODES = ["Digit0", "Numpad0", "Delete"]

interface Props {
  /** Name für Vorleser und Tooltip */
  label: string
  value: number
  min: number
  max: number
  step: number
  /** Wert nach Doppelklick, 0-Taste oder Entf */
  reset: number
  /** Wert in Worten für Vorleser */
  spoken: string
  /** Kurzer Wert neben dem Regler. Fehlt er, steht der Wert schon in einem Feld daneben. */
  shown?: string
  hint: string
  className: string
  onChange: (value: number) => void
}

/** Waagerechter Regler mit sichtbarem Wert. Pfeiltasten, Bild auf/ab, Pos1 und Ende kommen vom Browser. */
export function Slider({ label, value, min, max, step, reset, spoken, shown, hint, className, onChange }: Props) {
  return (
    <span className="flex items-center gap-1" title={`${label}: ${spoken}. ${hint}`}>
      <input
        type="range" aria-label={label} aria-valuetext={spoken} min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(e.target.valueAsNumber)}
        onPointerDown={() => grab(CLICK_PAUSE_MS)}
        onDoubleClick={() => onChange(reset)}
        onKeyDown={({ code }) => { grab(); if (RESET_CODES.includes(code)) onChange(reset) }}
        className={`h-4 cursor-pointer accent-[#69d7ff] ${className}`}
      />
      {shown !== undefined && <span aria-hidden className="w-11 text-right text-[11px] tabular-nums text-[#9aa7bc]">{shown}</span>}
    </span>
  )
}
