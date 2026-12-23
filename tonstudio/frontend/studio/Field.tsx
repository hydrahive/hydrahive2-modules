import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { CLICK_PAUSE_MS, grab } from "./history"
import { useStudio } from "./store"

interface Props {
  label: string
  /** Wert, wie er im Feld steht */
  value: string
  /** Die gewählten Blöcke haben verschiedene Werte: Das Feld bleibt leer und sagt es. */
  mixed?: string
  hint?: string
  maxLength?: number
  /** Lässt sich die Eingabe verstehen? Sonst bleibt der alte Wert. */
  valid?: (text: string) => boolean
  onCommit: (text: string) => void
  /** Pfeiltasten und die Knöpfe − und +, `big` mit Umschalt */
  onStep?: (direction: 1 | -1, big: boolean) => void
}

const stepper = "h-7 w-6 shrink-0 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] text-sm font-bold text-[#9aa7bc] hover:text-[#e8eef8]"

/**
 * Eingabefeld des Inspektors. Enter, Tab oder ein Klick daneben übernimmt, Esc verwirft, jede Eingabe ist ein Schritt im
 * Verlauf. Mit `key` je Spur oder Auswahl benutzen: Ein angefangener Text gehört nie zum nächsten Block.
 */
export function Field({ label, value, mixed, hint, maxLength, valid, onCommit, onStep }: Props) {
  const { t } = useTranslation("tonstudio")
  const [draft, setDraft] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const wrong = draft !== null && draft.trim() !== "" && valid?.(draft) === false

  function commit() {
    if (draft === null) return
    setDraft(null)
    const text = draft.trim()
    if (mixed !== undefined ? text === "" : text === value) return
    if (valid?.(text) !== false) onCommit(text)
  }

  // Beim Klick auf einen anderen Block wechselt die Auswahl schon vor dem Verlassen des Felds: vorher übernehmen
  useEffect(() => {
    if (draft === null) return
    const outside = (e: PointerEvent) => { if (e.target !== input.current) commit() }
    document.addEventListener("pointerdown", outside, { capture: true })
    return () => document.removeEventListener("pointerdown", outside, { capture: true })
  })

  function keys(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return
    const { key, shiftKey } = e
    const letter = key.toLowerCase()
    if (key === "Enter") commit()
    else if (key === "Escape") {
      if (draft === null) return          // nichts zu verwerfen: Esc gehört dem Fenster darum herum
      setDraft(null)
    } else if (onStep && (key === "ArrowUp" || key === "ArrowDown")) {
      setDraft(null)
      grab()
      onStep(key === "ArrowUp" ? 1 : -1, shiftKey)
    } else if (draft === null && (e.ctrlKey || e.metaKey) && !e.altKey && (letter === "z" || letter === "y")) {
      // Nichts getippt: Strg+Z meint den Song, nicht den Text
      const { undo, redo } = useStudio.getState()
      if (letter === "y" || shiftKey) redo()
      else undo()
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  const button = (direction: 1 | -1) => {
    const name = direction === 1 ? t("field_more", { label }) : t("field_less", { label })
    return (
      <button type="button" className={stepper} aria-label={name} title={name} onClick={(e) => { grab(CLICK_PAUSE_MS); onStep!(direction, e.shiftKey) }}>
        {direction === 1 ? "+" : "−"}
      </button>
    )
  }
  return (
    <div className="flex items-center gap-2 text-xs text-[#9aa7bc]" title={hint}>
      <span aria-hidden className="w-24 shrink-0">{label}</span>
      <span className="flex min-w-0 flex-1 gap-1">
        {onStep && button(-1)}
        <input
          ref={input} aria-label={label} value={draft ?? (mixed !== undefined ? "" : value)} placeholder={mixed} maxLength={maxLength} aria-invalid={wrong || undefined}
          autoComplete="off" spellCheck={false} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={keys} onFocus={(e) => e.target.select()}
          className={`h-7 w-0 min-w-0 flex-1 rounded-[4px] border bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 text-sm text-[#e8eef8] outline-none placeholder:text-xs placeholder:italic placeholder:text-[#fbbf24] focus:border-[#69d7ff]/60 ${onStep ? "text-center tabular-nums" : ""} ${wrong ? "border-rose-400" : "border-[rgb(var(--hh-s-rand,42_54_75))]"}`}
        />
        {onStep && button(1)}
      </span>
    </div>
  )
}
