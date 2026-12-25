import { useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from "react"
import { barAt, barBefore } from "../../core/bars"
import { PPQ } from "../../core/time"
import { playEnd } from "../facts"
import { position, seek, usePlayer } from "../player"
import { useStudio } from "../store"
import type { SheetCursor } from "./sheetCursor"
import type { SheetHand } from "./sheetHand"
import type { SheetView } from "./sheetView"
import type { SheetEdit } from "./useSheetEdit"

/** Diese Tasten rollen das Blatt. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown"])

/** Taktweise und zum Anfang oder Ende, wie im Zeitlineal. Ergibt die neue Songstelle. */
function keyTarget(code: string): number | null {
  const { song } = useStudio.getState()
  if (!song) return null
  if (code === "Home") return 0
  if (code === "End") return playEnd(song)
  if (code === "ArrowRight") return barAt(song.signature_map, position()).next
  // Im Lauf ist der Taktstrich gleich wieder vorbei: einen Schlag lang gilt „zurück“ noch dem Takt davor
  if (code === "ArrowLeft") return barBefore(song.signature_map, position(), usePlayer.getState().state === "playing" ? PPQ : 0)
  return null
}

/** Verbindet Strich und Papier mit der Wiedergabe. Die Griffe gehören an den Rollbereich, `click` an das Papier. `edit` kommt zuerst dran: Ausgewählte Noten haben eigene Tasten. `onJump` bekommt den neuen Takt und muss gleich bleiben. */
export function useSheetCursor(cursor: SheetCursor | null, view: SheetView | null, hand: SheetHand | null, edit: SheetEdit, onJump: (bar: number) => void) {
  const now = useRef(cursor)
  useEffect(() => {
    now.current = cursor
    if (!cursor) return
    cursor.setPlaying(usePlayer.getState().state === "playing")
    const off = usePlayer.subscribe((next, before) => {
      cursor.setPlaying(next.state === "playing")
      if (next.jumps !== before.jumps) cursor.jumped()
    })
    return () => {
      off()
      cursor.stop()
    }
  }, [cursor])

  return useMemo(() => {
    const scrolled = () => now.current?.scrolled()
    const jump = (tick: number, quiet = false) => {
      seek(tick)
      const { song } = useStudio.getState()
      // `seek` begrenzt auf das Songende, darum zählt, wo es wirklich hinging.
      if (song && !quiet) onJump(barAt(song.signature_map, position()).bar)
    }
    return {
      click: (e: MouseEvent<HTMLElement>) => {
        if (hand?.click(e)) return
        const { left, top } = e.currentTarget.getBoundingClientRect(), x = e.clientX - left, y = e.clientY - top
        const picked = edit.pick(x, y, e.shiftKey || e.ctrlKey || e.metaKey), tick = picked === undefined ? view?.songTick(x, y) ?? null : picked
        // Ein getroffener Kopf ist schon mit seinem Takt angesagt.
        if (tick !== null) jump(Math.round(tick), picked !== undefined)
      },
      scroller: {
        onWheel: (e: { ctrlKey: boolean }) => { if (!e.ctrlKey) scrolled() },
        onTouchMove: scrolled,
        // Der Rollbalken gehört zum Rollbereich selbst, das Papier liegt darin.
        onPointerDown: (e: { target: EventTarget; currentTarget: EventTarget; button: number }) => { if (e.target === e.currentTarget || e.button === 1) scrolled() },
        onKeyDown: (e: KeyboardEvent) => {
          if (edit.keyDown(e)) return
          const { code } = e
          if (e.ctrlKey || e.metaKey || e.altKey) return
          if (SCROLL_KEYS.has(code)) return scrolled()
          const tick = keyTarget(code)
          if (tick === null) return
          e.preventDefault()
          jump(tick)
        },
      },
    }
  }, [view, hand, edit, onJump])
}
