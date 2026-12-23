// Verhalten des Rasters neben dem Zeichnen: Platz für die Leiste, laufender Schritt, Fokus.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { stepTicks } from "../../edit/beat"
import type { Roll } from "../piano/roll"
import { position, usePlayer } from "../player"
import { HEAD_PX, LANE_PX, ROW_PX } from "./beatLook"

/** Kopf, vier Zeilen und die Leiste: Ab dieser Höhe steht sie von selbst offen. */
const ROOM_PX = HEAD_PX + 4 * ROW_PX + LANE_PX

/** Ist im Editor Platz für vier Zeilen und die offene Leiste? */
export function useRoomy(root: { current: HTMLDivElement | null }): boolean {
  const [roomy, setRoomy] = useState(false)
  useLayoutEffect(() => {
    const el = root.current!
    const measure = () => setRoomy(el.clientHeight >= ROOM_PX)
    measure()
    const size = new ResizeObserver(measure)
    size.observe(el)
    return () => size.disconnect()
  }, [root])
  return roomy
}

/** Lässt den laufenden Schritt leuchten. Bewegt wird nur ein Element, React zeichnet dabei nichts. */
export function useLamp(lamp: { current: HTMLDivElement | null }, roll: Roll): void {
  const playing = usePlayer((s) => s.state === "playing")
  useEffect(() => {
    const el = lamp.current!
    const { part, pattern, origin, loose } = roll
    let frame = 0
    let shown = -1
    const show = (step: number) => {
      if (step === shown) return
      shown = step
      el.dataset.lamp = step < 0 ? "" : `${step}`
      el.style.visibility = step < 0 ? "hidden" : "visible"
      if (step >= 0) el.style.transform = `translateX(${step * 100}%)`
    }
    const run = () => {
      frame = requestAnimationFrame(run)
      const now = position()
      const inside = !loose && now >= part.tick_start && now < part.tick_start + part.length
      show(inside ? Math.min(pattern.grid.steps - 1, Math.floor(((now - origin) % pattern.length) / stepTicks(pattern))) : -1)
    }
    if (playing) run()
    else el.style.visibility = "hidden"
    return () => cancelAnimationFrame(frame)
  }, [lamp, roll, playing])
}

/**
 * Verschwindet das Feld mit dem Fokus (weniger Schritte, anderes Pattern), nimmt ihn das Raster. Sonst läge er auf der
 * Seite, und Entf träfe den Block auf der Zeitachse. Liefert, was das Raster bei `onFocus` und `onBlur` meldet.
 */
export function useKeptFocus(root: { current: HTMLDivElement | null }): (target: Element | null) => void {
  const held = useRef<Element | null>(null)
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return
    held.current = null
    if (document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  })
  return useCallback((target) => { held.current = target }, [])
}
