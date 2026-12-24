import { useEffect, type RefObject } from "react"
import type { SongEvent } from "../../edit/eventFields"
import type { Roll } from "../piano/roll"
import { usePlayer } from "../player"
import { rowsAt } from "./listNav"
import { ROW } from "./ListRow"
import { tickNow } from "./listStore"

/**
 * Markiert bei der Wiedergabe die Zeilen, die gerade begonnen haben, und rollt mit. Bewegt wird nur ein Element, React
 * zeichnet erst, wenn andere Zeilen ins Bild kommen.
 */
export function useListLamp(lamp: RefObject<HTMLDivElement | null>, box: RefObject<HTMLDivElement | null>, list: readonly SongEvent[], roll: Roll, follow: boolean): void {
  const playing = usePlayer((s) => s.state === "playing")
  useEffect(() => {
    const el = lamp.current, scroller = box.current
    if (!el || !scroller) return
    el.style.visibility = "hidden"
    if (!playing) return
    let frame = 0, shown = -1
    const run = () => {
      frame = requestAnimationFrame(run)
      const tick = tickNow(roll), rows = tick === null ? null : rowsAt(list, tick), last = rows?.last ?? -1
      if (last === shown) return
      shown = last
      el.dataset.lamp = rows ? `${rows.last}` : ""
      el.style.visibility = rows ? "visible" : "hidden"
      if (!rows) return
      const top = rows.first * ROW, room = scroller.clientHeight - ROW
      el.style.transform = `translateY(${top}px)`
      el.style.height = `${(rows.last - rows.first + 1) * ROW}px`
      if (follow && (top < scroller.scrollTop || top + ROW > scroller.scrollTop + room)) scroller.scrollTop = Math.max(0, top - room / 3)
    }
    run()
    return () => cancelAnimationFrame(frame)
  }, [lamp, box, list, roll, follow, playing])
}
