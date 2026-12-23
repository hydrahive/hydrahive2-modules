// Listen durch Ziehen umsortieren, für Spuren (untereinander) und Songablauf (nebeneinander, mit Umbruch).
import { useCallback, useEffect, useRef, useState, type PointerEvent as Press, type RefObject } from "react"

export type Axis = "x" | "y"
type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">

/** Lücke unter dem Zeiger: 0 vor dem ersten Eintrag, `boxes.length` hinter dem letzten */
export function gapAt(boxes: readonly Box[], x: number, y: number, axis: Axis): number {
  return boxes.filter((b) => {
    if (axis === "y") return y > (b.top + b.bottom) / 2
    return y > b.bottom || (y >= b.top && x > (b.left + b.right) / 2)
  }).length
}

/** Platz in der Liste nach dem Verschieben. Die Lücken direkt vor und hinter dem Eintrag ändern nichts. */
export const placeFor = (from: number, gap: number): number => (gap > from ? gap - 1 : gap)

export interface Dragged {
  id: string
  gap: number
  /** Nur untereinander: Der Zeiger liegt noch auf der Zeile vor der Lücke. */
  over: boolean
}

const DRAG_PX = 4
/** So nah am Rand der Rollfläche rollt sie mit */
const EDGE_PX = 28
const ROLL_PX = 8

function scroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p
  }
  return null
}

/**
 * Einträge tragen `data-item="<id>"`. `start` gehört an `onPointerDown` des Griffs, `onDrop` bekommt die Lücke, in der
 * losgelassen wurde. Esc bricht ab, andere Tasten ruhen beim Ziehen.
 */
export function useReorder(list: RefObject<HTMLElement | null>, axis: Axis, onDrop: (id: string, gap: number, over: boolean) => void) {
  const [drag, setDrag] = useState<Dragged | null>(null)
  const drop = useRef(onDrop)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => { drop.current = onDrop })
  useEffect(() => () => stop.current?.(), [])

  const start = useCallback((e: Press, id: string) => {
    if (e.button !== 0 || !e.isPrimary) return
    stop.current?.()
    const { pointerId } = e
    const from = { x: e.clientX, y: e.clientY }
    const at = { ...from }
    let gap: number | null = null
    let over = false
    let frame = 0
    const look = () => {
      const boxes = [...(list.current?.querySelectorAll("[data-item]") ?? [])].map((el) => el.getBoundingClientRect())
      const next = gapAt(boxes, at.x, at.y, axis)
      const still = axis === "y" && next > 0 && at.y <= boxes[next - 1].bottom
      if (next === gap && still === over) return
      gap = next
      over = still
      setDrag({ id, gap, over })
    }
    const roll = () => {
      frame = requestAnimationFrame(roll)
      const area = list.current && scroller(list.current)
      if (!area) return
      const { top, bottom } = area.getBoundingClientRect()
      const by = at.y < top + EDGE_PX ? -ROLL_PX : at.y > bottom - EDGE_PX ? ROLL_PX : 0
      if (by === 0) return
      area.scrollTop += by
      look()
    }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      at.x = ev.clientX
      at.y = ev.clientY
      if (gap === null) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < DRAG_PX) return
        if (axis === "y") frame = requestAnimationFrame(roll)
      }
      look()
    }
    const end = () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      window.removeEventListener("keydown", key, { capture: true })
      stop.current = null
      if (gap === null) return
      setDrag(null)
      // Der Klick, der auf das Loslassen folgt, gehört noch zum Ziehen
      const swallow = (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation() }
      window.addEventListener("click", swallow, { capture: true })
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }))
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const target = gap
      end()
      if (target !== null) drop.current(id, target, over)
    }
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) end() }
    const key = (ev: KeyboardEvent) => {
      if (gap === null) return
      ev.preventDefault()
      ev.stopPropagation()          // Strg+Z oder Entf nicht mitten im Zug
      if (ev.key === "Escape") end()
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancel)
    window.addEventListener("keydown", key, { capture: true })
    stop.current = end
  }, [axis, list])

  return { drag, start }
}

/** Setzt den Fokus auf einen Eintrag: Nach Umsortieren, Umbenennen oder Löschen ginge er sonst verloren. */
export function focusItem(list: HTMLElement | null, index: number): void {
  const grips = list?.querySelectorAll<HTMLElement>("[data-grip]")
  if (grips?.length) grips[Math.min(Math.max(0, index), grips.length - 1)].focus()
}
