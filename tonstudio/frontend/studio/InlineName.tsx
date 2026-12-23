import { useEffect, useRef, useState } from "react"

interface Props {
  value: string
  label: string
  maxLength: number
  className?: string
  /** `null`: abgebrochen */
  onDone: (name: string | null) => void
}

/** Namensfeld an Ort und Stelle: Enter oder ein Klick daneben übernimmt, Esc bricht ab. Alles zusammen ist ein Schritt. */
export function InlineName({ value, label, maxLength, className = "", onDone }: Props) {
  const [draft, setDraft] = useState(value)
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const finish = (name: string | null) => {
    if (done.current) return          // das Verschwinden des Felds meldet sich noch einmal als Verlassen
    done.current = true
    onDone(name)
  }
  return (
    <input
      ref={input} aria-label={label} value={draft} maxLength={maxLength}
      className={`min-w-0 rounded-[4px] border border-[#69d7ff]/60 bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 text-sm font-bold text-[#e8eef8] outline-none ${className}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(draft.trim())}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key !== "Enter" && e.key !== "Escape") return
        e.preventDefault()          // sonst drückt dasselbe Enter den Knopf, der danach den Fokus bekommt
        finish(e.key === "Enter" ? draft.trim() : null)
      }}
    />
  )
}
