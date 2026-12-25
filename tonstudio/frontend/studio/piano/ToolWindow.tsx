// Fenster der Werkzeugzeile: gemeinsamer Rahmen und Bausteine. Es bleibt offen, damit sich dabei Noten wählen und Werte
// ausprobieren lassen.
import { X } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { GRID_KINDS, NOTE_VALUES, type GridChoice, type GridKind, type NoteValue } from "./noteCommands"

const GAP = 8
/** So viel Höhe soll ein Fenster unter der Transportleiste mindestens haben */
const MIN_HEIGHT = 340
export const PICK = "min-w-0 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-0.5 text-xs text-[#e8eef8]"

interface Props {
  label: string
  hint: string
  icon: ReactNode
  /** Der Name steht dabei, wenn die Zeile breit genug ist. */
  named?: boolean
  open: boolean
  onOpen: (open: boolean) => void
  /** Zeile neben dem Schließen-Knopf */
  title: ReactNode
  /** Breite in Pixeln */
  width: number
  /** Tasten gelten nur dem Fenster, nicht den Noten dahinter */
  ownKeys?: boolean
  children: ReactNode
}

/** Beschriftung neben einem Symbol. Auf schmalen Fenstern bräche die Werkzeugzeile sonst um und nähme den Noten Platz. */
export const WideName = ({ children }: { children: ReactNode }) => <span className="ml-1 hidden min-[1680px]:inline">{children}</span>

/** Knopf samt Fenster */
export function ToolWindow({ label, hint, icon, named, open, onOpen, title, width, ownKeys, children }: Props) {
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <CockpitButton
        ref={button} className="px-1.5 py-1" tone={open ? "primary" : "default"} aria-haspopup="dialog" aria-expanded={open}
        aria-label={label} title={`${label}: ${hint}`} onClick={() => onOpen(!open)}
      ><span className="flex items-center">{icon}{named && <WideName>{label}</WideName>}</span></CockpitButton>
      {open && (
        <Frame label={label} title={title} width={width} ownKeys={ownKeys} anchor={button} onClose={() => { onOpen(false); button.current?.focus() }}>{children}</Frame>
      )}
    </>
  )
}

/** Schwebendes Fenster über seinem Knopf (`anchor`), ganz oben auf der Seite darunter. `beside`: daneben und unter der Transportleiste, damit `anchor`, Start und Stopp frei bleiben */
export function Frame({ label, title, width, ownKeys, anchor, beside = false, onClose, onKey, children }: Pick<Props, "label" | "title" | "width" | "ownKeys" | "children"> & { anchor: { current: HTMLElement | null }; beside?: boolean; onClose: () => void; onKey?: (e: KeyboardEvent) => void }) {
  const { t } = useTranslation("tonstudio")
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number; maxHeight?: number }>({ left: 0, top: 0 })

  // Über dem Knopf, damit die Noten frei bleiben. Reicht der Platz nicht, rückt das Fenster ins Bild.
  useLayoutEffect(() => {
    const place = () => {
      const { left, right, top, bottom } = anchor.current!.getBoundingClientRect()
      const { offsetWidth, offsetHeight } = box.current!
      const fit = (value: number, most: number) => Math.max(GAP, Math.min(value, most - GAP))
      if (beside) {
        const next = right + GAP + offsetWidth <= window.innerWidth - GAP ? right + GAP : left - GAP - offsetWidth
        const bar = document.querySelector("[data-transport]")?.getBoundingClientRect().bottom ?? 0
        // Auf niedrigen Fenstern bliebe darunter zu wenig übrig, dort zählt der Platz mehr.
        const from = bar > 0 && window.innerHeight - bar >= MIN_HEIGHT ? bar + GAP : GAP
        const maxHeight = window.innerHeight - from - GAP
        const height = Math.min(offsetHeight, maxHeight)
        return setAt({ left: fit(next, window.innerWidth - offsetWidth), top: Math.max(from, fit(bottom - height, window.innerHeight - height)), maxHeight })
      }
      setAt({ left: fit(left, window.innerWidth - offsetWidth), top: fit(top < window.innerHeight / 3 ? bottom + GAP : top - offsetHeight - GAP, window.innerHeight - offsetHeight) })
    }
    place()
    const size = new ResizeObserver(place)
    size.observe(box.current!)
    size.observe(document.body)
    return () => size.disconnect()
  }, [anchor, beside])
  useEffect(() => box.current!.focus(), [])

  return createPortal(
    <div
      ref={box} data-piano-tools data-own-keys={ownKeys || undefined} role="dialog" aria-label={label} tabIndex={-1} style={{ ...at, width }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return onKey?.(e)
        e.preventDefault()
        e.stopPropagation()           // hebt sonst auch die Auswahl der Noten auf
        onClose()
      }}
      className="fixed z-40 scroll-pt-12 max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[6px] border border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-kopf,31_42_61))] p-3 text-xs text-[#9aa7bc] shadow-xl shadow-black/50 outline-none"
    >
      <div className={`mb-2 flex items-center justify-between gap-3 ${beside ? "sticky -top-3 z-10 -mx-3 -mt-3 bg-[rgb(var(--hh-s-kopf,31_42_61))] px-3 pb-1 pt-3" : ""}`}>
        {title}
        <button type="button" aria-label={t("window_close", { name: label })} title={t("window_close", { name: label })} onClick={onClose} className="rounded-[4px] p-0.5 hover:text-[#e8eef8]"><X size={14} aria-hidden /></button>
      </div>
      {children}
    </div>,
    document.body,
  )
}

const kept = new Map<string, object>()
/** Werte eines Fensters. Sie überdauern das Schließen, nicht das Neuladen der Seite. */
export function useKept<T extends object>(name: string, start: T): [T, (change: Partial<T>) => void] {
  const [value, setValue] = useState(() => (kept.get(name) as T | undefined) ?? start)
  useEffect(() => void kept.set(name, value), [name, value])
  return [value, (change) => setValue((now) => ({ ...now, ...change }))]
}

/** Notenwert und Art: gerade, Triole, punktiert */
export function GridPick({ value: { value, kind }, onChange }: { value: GridChoice; onChange: (change: Partial<GridChoice>) => void }) {
  const { t } = useTranslation("tonstudio")
  return (
    <>
      <select aria-label={t("grid_value")} value={value} onChange={(e) => onChange({ value: e.target.value as NoteValue })} className={PICK}>
        {Object.keys(NOTE_VALUES).map((name) => <option key={name}>{name}</option>)}
      </select>
      <select aria-label={t("grid_kind")} value={kind} onChange={(e) => onChange({ kind: e.target.value as GridKind })} className={PICK}>
        {GRID_KINDS.map((kind) => <option key={kind} value={kind}>{t(`grid_${kind}`)}</option>)}
      </select>
    </>
  )
}

export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div role="group" aria-label={title} className="mb-2 flex flex-col items-start gap-1.5">
    <p className="font-black text-[#e8eef8]">{title}</p>
    {children}
  </div>
)
export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-6 w-full items-center gap-2"><span aria-hidden className="w-28 shrink-0">{label}</span>{children}</div>
)
