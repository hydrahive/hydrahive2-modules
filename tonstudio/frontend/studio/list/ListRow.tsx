import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import type { SongEvent } from "../../edit/eventFields"
import { cellText, COLUMNS, editText, fieldOf, parseCell, type ListLook } from "./listText"

/** Höhe einer Zeile und des Kopfs in Pixeln */
export const ROW = 24
export const GRID = "grid grid-cols-[7rem_8rem_minmax(9rem,1fr)_6rem_7rem_9.5rem_5rem_7rem]"
const cell = "flex min-w-0 items-center border-r border-[rgb(var(--hh-s-rand,42_54_75))] px-2"

/** Was mit der Eingabe geschieht: übernehmen und bleiben, weiter oder zurück zum nächsten Feld, verwerfen */
export type Leave = "stay" | "next" | "back" | "blur" | "cancel"

interface Props {
  x: SongEvent
  row: number
  chosen: boolean
  /** Treffer in der Vorschau einer Regel */
  marked: boolean
  /** Spalte mit dem Cursor, -1: Er steht in einer anderen Zeile. */
  col: number
  editing: boolean
  look: ListLook
  onLeave: (value: number | null, how: Leave) => void
}

export const cellId = (row: number, col: number) => `event-cell-${row}-${col}`

/** Eine Zeile. Beim Rollen kommen nur neue dazu, die übrigen zeichnet React nicht noch einmal. */
export const ListRow = memo(function ListRow({ x, row, chosen, marked, col, editing, look, onLeave }: Props) {
  return (
    <div
      role="row" aria-rowindex={row + 2} aria-selected={chosen} data-row={row} data-marked={marked || undefined} style={{ height: ROW, transform: `translateY(${row * ROW}px)` }}
      className={`absolute inset-x-0 top-0 ${GRID} border-b border-[rgb(var(--hh-s-rand,42_54_75))] text-xs tabular-nums ${chosen ? "bg-[#163248] text-[#c8f2ff]" : "text-[#e8eef8]"} ${marked ? "shadow-[inset_6px_0_0_#fbbf24]" : ""}`}
    >
      {COLUMNS.map((column, i) => {
        const field = fieldOf(column)
        return (
          <div
            key={column} id={cellId(row, i)} role="gridcell" aria-colindex={i + 1} data-col={i} aria-readonly={column === "kind" || undefined}
            className={`${cell} ${i === col ? "outline outline-1 -outline-offset-1 outline-[#69d7ff]/50 group-focus-within:outline-2 group-focus-within:-outline-offset-2 group-focus-within:outline-[#69d7ff]" : ""}`}
          >{editing && i === col && field ? <CellInput start={editText(x, field, look)} parse={(text) => parseCell(x, field, text, look)} onLeave={onLeave} /> : <span className="truncate">{cellText(x, column, look)}</span>}</div>
        )
      })}
    </div>
  )
})

/** Enter und Tab übernehmen, auch ein Klick daneben. Esc verwirft. */
function CellInput({ start, parse, onLeave }: { start: string; parse: (text: string) => number | null; onLeave: Props["onLeave"] }) {
  const [text, setText] = useState(start)
  /** Unberührt ändert Enter nichts, auch nicht bei mehreren gewählten Zeilen. */
  const [touched, setTouched] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const value = parse(text)
  useLayoutEffect(() => { input.current!.focus({ preventScroll: true }); input.current!.select() }, [])
  function leave(how: Leave) {
    if (done.current) return
    done.current = true
    onLeave(touched && how !== "cancel" ? value : null, how)
  }
  function keys(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    const { code } = e
    const how: Leave | null = code === "Enter" || code === "NumpadEnter" ? "stay" : code === "Escape" ? "cancel" : code === "Tab" ? (e.shiftKey ? "back" : "next") : null
    if (!how) return
    e.preventDefault()
    // Nicht zu verstehen: stehen bleiben, damit nichts Getipptes still verschwindet.
    if (how === "cancel" || !touched || value !== null) leave(how)
  }
  return (
    <input
      ref={input} value={text} aria-invalid={(touched && value === null) || undefined} autoComplete="off" spellCheck={false}
      onChange={(e) => { setText(e.target.value); setTouched(true) }} onKeyDown={keys} onBlur={() => leave("blur")}
      className={`-mx-1 h-5 w-full min-w-0 rounded-[3px] border bg-[rgb(var(--hh-s-tief,13_20_32))] px-1 text-xs text-[#e8eef8] outline-none ${touched && value === null ? "border-rose-400" : "border-[#69d7ff]"}`}
    />
  )
}
