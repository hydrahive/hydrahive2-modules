import { createContext, useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"

/** Wo ein Menü aufgeht (Fenster) */
export interface Place {
  x: number
  y: number
}

/** Rand zum Fenster */
const GAP = 8
const ITEMS = "button:not(:disabled)"
const Close = createContext<() => void>(() => undefined)

/** Schwebendes Menü. Pfeiltasten wandern, Esc oder ein Klick daneben schließt. */
export function Menu({ place, label, onClose, children }: { place: Place; label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: place.x, top: place.y })

  useLayoutEffect(() => {
    const el = box.current!
    const { width, height } = el.getBoundingClientRect()
    setAt({
      left: Math.max(GAP, Math.min(place.x, window.innerWidth - width - GAP)),
      top: Math.max(GAP, Math.min(place.y, window.innerHeight - height - GAP)),
    })
    el.querySelector<HTMLElement>(ITEMS)?.focus()
  }, [place])

  function keys(e: KeyboardEvent) {
    e.stopPropagation()             // React reicht Tasten sonst an die Zeitachse weiter
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault()
      return onClose()
    }
    const all = [...box.current!.querySelectorAll<HTMLElement>(ITEMS)]
    const now = all.indexOf(document.activeElement as HTMLElement)
    const next = {
      ArrowDown: now + 1, ArrowRight: now + 1, ArrowUp: now - 1 + all.length, ArrowLeft: now - 1 + all.length, Home: 0, End: all.length - 1,
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    all[next % all.length]?.focus()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50" onKeyDown={keys} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onClose() }}
      onPointerDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose() }}
    >
      <div
        ref={box} role="menu" aria-label={label} style={at}
        className="fixed max-h-[calc(100vh-16px)] min-w-56 overflow-y-auto rounded-[6px] border border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-kopf,31_42_61))] py-1 text-sm text-[#e8eef8] shadow-xl shadow-black/50"
      >
        <Close.Provider value={onClose}>{children}</Close.Provider>
      </div>
    </div>,
    document.body,
  )
}

interface ItemProps {
  children: ReactNode
  onPick: () => void
  /** Taste mit derselben Wirkung */
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  /** Einer von mehreren Werten, nur einer ist gewählt */
  checked?: boolean
}

/** Schließt das Menü zuerst: So bekommt ein Eingabefeld, das der Befehl öffnet, danach den Fokus. */
export function MenuItem({ children, onPick, shortcut, disabled, danger, checked }: ItemProps) {
  const close = useContext(Close)
  return (
    <button
      type="button" role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked} disabled={disabled}
      onClick={() => { close(); onPick() }}
      className={`flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left outline-none disabled:opacity-40 ${danger
        ? "text-rose-200 hover:bg-rose-500/20 focus-visible:bg-rose-500/25" : "hover:bg-[#69d7ff]/15 focus-visible:bg-[#69d7ff]/20"} ${checked ? "font-bold text-[#c8f2ff]" : ""}`}
    >
      <span>{checked !== undefined && <span aria-hidden className="inline-block w-4">{checked ? "✓" : ""}</span>}{children}</span>
      {shortcut && <kbd aria-hidden className="font-sans text-xs text-[#9aa7bc]">{shortcut}</kbd>}
    </button>
  )
}

/** Farbfeld im Menü, `color: null` ist die automatische Farbe. */
export function MenuColor({ color, name, checked, onPick }: { color: string | null; name: string; checked: boolean; onPick: () => void }) {
  const close = useContext(Close)
  return (
    <button
      type="button" role="menuitemradio" aria-checked={checked} aria-label={name} title={name} onClick={() => { close(); onPick() }}
      style={color ? { backgroundColor: color } : undefined}
      className={`grid h-5 w-5 place-items-center rounded-full border text-[10px] font-black outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff] ${color ? "" : "text-[#9aa7bc]"} ${checked ? "border-white ring-1 ring-white" : "border-white/25 hover:border-white"}`}
    >{color ? "" : "A"}</button>
  )
}

export const MenuLine = () => <div role="separator" className="my-1 border-t border-[rgb(var(--hh-s-rand,42_54_75))]" />
export const MenuTitle = ({ children }: { children: ReactNode }) => <p className="px-3 pb-0.5 pt-1.5 text-xs text-[#9aa7bc]">{children}</p>
