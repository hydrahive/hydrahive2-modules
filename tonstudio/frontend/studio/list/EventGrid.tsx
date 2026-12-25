import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import { useTranslation } from "react-i18next"
import type { SongEvent } from "../../edit/eventFields"
import { indexIn, type EventChoice, type EventEdit } from "../../edit/eventList"
import { takeFocus, useLower } from "../lowerStore"
import type { Roll } from "../piano/roll"
import { listKey, nextCell, type ListSpot } from "./listNav"
import { cellId, GRID, ListRow, ROW, type Leave } from "./ListRow"
import { chooseEvents, chosenEvents, editCells, removeEvents, useEventList } from "./listStore"
import { canEdit, COLUMNS, fieldOf, type ListLook } from "./listText"
import { useListLamp } from "./useListLamp"

/** So viele Zeilen stehen über und unter dem Sichtbaren bereit */
const SPARE = 8
const same = (x: SongEvent) => x

/** Tabelle der Ereignisse. Im Dokument stehen nur die sichtbaren Zeilen. */
export function EventGrid({ roll, list, chosen, marks, look }: { roll: Roll; list: readonly SongEvent[]; chosen: EventChoice; marks: EventChoice | null; look: ListLook }) {
  const { t } = useTranslation("tonstudio")
  const id = roll.part.pattern_id
  const box = useRef<HTMLDivElement>(null), lamp = useRef<HTMLDivElement>(null)
  const [first, setFirst] = useState(0)
  const [fits, setFits] = useState(20)
  /** Der Cursor hängt am Ereignis: Ändert sich die Reihenfolge, geht er mit. `row` gilt, wenn es verschwunden ist. */
  const [at, setAt] = useState<{ x: SongEvent | null; row: number; col: number }>({ x: null, row: 0, col: 0 })
  const [editing, setEditing] = useState(false)
  const anchor = useRef<SongEvent | null>(null)
  /** Was die letzte Eingabe geändert hat: altes Ereignis → neues */
  const edited = useRef<EventEdit["changed"] | null>(null)
  const follow = useEventList((s) => s.follow)
  const asked = useLower((s) => s.focus)
  const index = indexIn(list)
  const spot: ListSpot = { row: Math.max(0, Math.min(list.length - 1, (at.x && index.get(at.x)) ?? at.row)), col: at.col }
  useListLamp(lamp, box, list, roll, follow)

  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => setFits(Math.ceil(el.clientHeight / ROW))
    measure()
    const size = new ResizeObserver(measure)
    size.observe(el)
    return () => size.disconnect()
  }, [])
  useEffect(() => { if (asked && takeFocus()) box.current?.focus({ preventScroll: true }) }, [asked])

  const reveal = useCallback((row: number) => {
    const el = box.current!, top = row * ROW, room = el.clientHeight - 2 * ROW
    if (top < el.scrollTop) el.scrollTop = top
    else if (top > el.scrollTop + room) el.scrollTop = top - room
  }, [])
  // Woanders gewählt, etwa in der Pianorolle, oder gerade angelegt: ins Bild holen. Eigene Klicks stehen schon dort.
  const own = useRef<EventChoice | null>(null)
  useEffect(() => {
    if (own.current && own.current.size === chosen.size && [...chosen].every((x) => own.current!.has(x))) return
    own.current = chosen
    const [x] = chosen, row = x && indexIn(list).get(x)
    if (row === undefined) return
    setAt((now) => ({ x, row, col: now.col }))
    anchor.current = x
    reveal(row)
  }, [chosen, list, reveal])

  const choose = (wanted: Iterable<SongEvent>) => {
    own.current = new Set(wanted)
    chooseEvents(id, own.current)
  }
  function go({ row, col }: ListSpot) {
    setAt({ x: list[row] ?? null, row, col })
    reveal(row)
  }
  function range(row: number, more: Iterable<SongEvent> = [], now = same) {
    const from = (anchor.current && index.get(anchor.current)) ?? spot.row
    choose([...more, ...list.slice(Math.min(from, row), Math.max(from, row) + 1).map(now)])
  }
  function toggle(x: SongEvent, held: EventChoice = chosen) {
    const next = new Set(held)
    if (!next.delete(x)) next.add(x)
    anchor.current = x
    choose(next)
  }
  function open({ row, col }: ListSpot) {
    const x = list[row]
    if (!x || !canEdit(x, COLUMNS[col])) return
    if (!chosen.has(x)) { anchor.current = x; choose([x]) }
    go({ row, col })
    setEditing(true)
  }

  function press(e: MouseEvent) {
    const cell = (e.target as Element).closest<HTMLElement>("[data-col]"), row = Number(cell?.parentElement?.dataset.row ?? NaN)
    if (e.button !== 0 || !cell || Number.isNaN(row) || (e.target as Element).closest("input")) return
    // Ein offenes Feld übernimmt erst seinen Text. Danach stehen geänderte Ereignisse unter neuen Objekten im Song.
    edited.current = null
    if (editing) box.current!.querySelector("input")?.blur()
    const changes = edited.current as EventEdit["changed"] | null
    const now = (y: SongEvent) => changes?.get(y) ?? y
    const x = now(list[row]), held = changes ? chosenEvents(id) : chosen
    if (e.shiftKey) { e.preventDefault(); range(row, e.ctrlKey || e.metaKey ? held : [], now) }
    else if (e.ctrlKey || e.metaKey) toggle(x, held)
    else { anchor.current = x; choose([x]) }
    setAt({ x, row, col: Number(cell.dataset.col) })
    reveal(row)
  }

  function keys(e: KeyboardEvent) {
    if (e.target !== box.current || e.altKey) return
    const held = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }
    const action = listKey(e.code, held, spot, list.length, Math.max(1, fits - 2))
    if (!action || (action.do === "delete" ? false : list.length === 0)) return
    e.preventDefault()
    const x = list[spot.row]
    if (action.do === "go") {
      go(action.to)
      if (action.choose === "range") range(action.to.row)
      else if (action.choose === "one") { anchor.current = list[action.to.row]; choose([list[action.to.row]]) }
    } else if (action.do === "edit") open(canEdit(x, COLUMNS[spot.col]) ? spot : nextCell(list, spot, 1) ?? spot)
    else if (action.do === "all") choose(list)
    else if (action.do === "toggle") toggle(x)
    else if (action.do === "single") choose(x ? [x] : [])
    // Gelöscht wird nur, was zu sehen ist: Was der Filter verbirgt, soll nicht heimlich verschwinden.
    else removeEvents(id, new Set([...chosen].filter((y) => index.has(y))))
  }

  const leave = useRef<(value: number | null, how: Leave) => void>(() => undefined)
  leave.current = (value, how) => {
    const x = list[spot.row], field = fieldOf(COLUMNS[spot.col])
    setEditing(false)
    if (how !== "blur") box.current?.focus({ preventScroll: true })
    const targets = new Set([...chosen].filter((y) => index.has(y)))
    const next = how === "next" || how === "back" ? nextCell(list, spot, how === "next" ? 1 : -1) : null
    const changed = value !== null && x && field ? editCells(id, targets.has(x) ? targets : new Set([x]), x, field, value) : null
    edited.current = changed
    const now = (y: SongEvent) => changed?.get(y) ?? y
    if (x) setAt({ x: now(x), row: spot.row, col: spot.col })
    if (!next) return
    const to = now(list[next.row])
    // In der nächsten Zeile gilt die Eingabe nur ihr, sonst weiter allen gewählten.
    if (next.row !== spot.row) { anchor.current = to; choose([to]) }
    setAt({ x: to, row: next.row, col: next.col })
    reveal(next.row)
    setEditing(true)
  }
  const onLeave = useCallback((value: number | null, how: Leave) => leave.current(value, how), [])

  const from = Math.max(0, first - SPARE), rows = useMemo(() => list.slice(from, first + fits + SPARE), [list, from, first, fits])
  // Der Cursor bleibt im Dokument, auch wenn er aus dem Bild gerollt ist: Sonst verlöre das offene Feld seinen Text.
  const away = editing && (spot.row < from || spot.row >= from + rows.length)
  const row = (x: SongEvent, i: number) => <ListRow key={i} x={x} row={i} chosen={chosen.has(x)} marked={marks?.has(x) ?? false} col={i === spot.row ? spot.col : -1} editing={editing && i === spot.row} look={look} onLeave={onLeave} />
  return (
    <div
      ref={box} role="grid" tabIndex={0} aria-label={t("list_grid", { name: roll.pattern.name || t("piano_unnamed") })} aria-rowcount={list.length + 1} aria-colcount={COLUMNS.length} aria-multiselectable
      aria-activedescendant={list.length > 0 ? cellId(spot.row, spot.col) : undefined} title={t("list_hint")} style={{ scrollbarWidth: "thin" }}
      className="group relative min-h-0 flex-1 select-none overflow-auto bg-[rgb(var(--hh-s-tief,13_20_32))] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
      onScroll={(e) => setFirst(Math.floor(e.currentTarget.scrollTop / ROW))} onMouseDown={press} onKeyDown={keys}
      onDoubleClick={(e) => { const cell = (e.target as Element).closest<HTMLElement>("[data-col]"); if (cell && !e.ctrlKey && !e.metaKey && !e.shiftKey) open({ row: Number(cell.parentElement!.dataset.row), col: Number(cell.dataset.col) }) }}
    >
      <div className="min-w-[59rem]">
        <div role="row" aria-rowindex={1} style={{ height: ROW }} className={`sticky top-0 z-[2] ${GRID} border-b border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-kopf,31_42_61))] text-xs font-bold text-[#9aa7bc]`}>
          {COLUMNS.map((c, i) => <div key={c} role="columnheader" aria-colindex={i + 1} className="truncate px-2 leading-6">{t(`list_col_${c}`)}</div>)}
        </div>
        <div role="rowgroup" className="relative" style={{ height: list.length * ROW }}>
          {rows.map((x, i) => row(x, from + i))}
          {away && row(list[spot.row], spot.row)}
          <div ref={lamp} data-list-lamp aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-l-4 border-emerald-300 bg-emerald-300/15" style={{ visibility: "hidden" }} />
        </div>
      </div>
      {list.length === 0 && <p role="status" className="sticky left-0 p-4 text-center text-sm text-[#9aa7bc]">{roll.pattern.notes.length + roll.pattern.events.length === 0 ? t("list_empty") : t("list_no_match")}</p>}
    </div>
  )
}
