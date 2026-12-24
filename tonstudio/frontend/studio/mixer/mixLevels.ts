// Pegel im Mischpult: Balken, gehaltene Spitze und höchster Wert. Schreibt je Bild direkt in die Seite, ohne React, und nur
// solange das Mischpult offen ist. Wer übersteuert war, steht in `useClipped`, bis jemand daraufklickt.
import { create } from "zustand"
import { fallTo, meterHeight } from "../meters"
import { busLevel, level } from "../player"
import { useStudio } from "../store"

export type StripKind = "track" | "group" | "master"
export const keyOf = (kind: StripKind, id: string): string => `${kind} ${id}`

/** Kanalzüge, deren Pegel über 0 dB lag */
export const useClipped = create<{ keys: ReadonlySet<string> }>()(() => ({ keys: new Set() }))
/** Höchster Pegel seit dem letzten Zurücksetzen */
const highest = new Map<string, number>()

export function resetPeak(key: string): void {
  highest.delete(key)
  const { keys } = useClipped.getState()
  if (keys.has(key)) useClipped.setState({ keys: new Set([...keys].filter((k) => k !== key)) })
}
useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id === before?.id) return
  highest.clear()
  useClipped.setState({ keys: new Set() })
})

/** So lange bleibt die Spitze stehen, in Sekunden */
export const HOLD_S = 1.5
export interface Shown {
  bar: number
  hold: number
  /** Sekunden, seit die Spitze erreicht war */
  age: number
}
export const SILENT: Shown = { bar: 0, hold: 0, age: 0 }

/** Nächstes Bild. `now`: Höhe des Pegels 0 bis 1 */
export function nextShown({ bar, hold, age }: Shown, now: number, seconds: number): Shown {
  const next = fallTo(bar, now, seconds)
  if (now > 0 && now >= hold) return { bar: next, hold: now, age: 0 }
  return { bar: next, hold: age + seconds < HOLD_S ? hold : fallTo(hold, now, seconds), age: age + seconds }
}

const peakOf = (key: string): number => {
  const [kind, id] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)]
  return kind === "track" ? level(id) : kind === "group" ? busLevel(id) : busLevel()
}
/** „−6,2“, unter −60 dB nichts */
export const peakText = (peak: number, language: string): string => {
  const db = 20 * Math.log10(peak)
  return db > -60 ? db.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "negative" }) : "–"
}

/** Zeichnet alle Kanalzüge `[data-levels]` in `root`, bis die Rückgabe aufgerufen wird. */
export function runLevels(root: HTMLElement, language: string): () => void {
  const shown = new WeakMap<HTMLElement, Shown>()
  const texts = new WeakMap<HTMLElement, number>()
  let last = performance.now()
  let frame = 0
  const draw = (time: number) => {
    const seconds = Math.max(0, time - last) / 1000
    last = time
    for (const strip of root.querySelectorAll<HTMLElement>("[data-levels]")) {
      const key = strip.dataset.levels!
      const peak = peakOf(key)
      const before = shown.get(strip) ?? SILENT
      const next = nextShown(before, meterHeight(peak), seconds)
      shown.set(strip, next)
      if (next.bar !== before.bar) strip.querySelector<HTMLElement>("[data-bar]")!.style.transform = `scaleY(${next.bar.toFixed(3)})`
      if (next.hold !== before.hold) {
        const line = strip.querySelector<HTMLElement>("[data-hold]")!
        line.style.transform = `translateY(${(-next.hold * 100).toFixed(1)}%)`
        line.style.opacity = next.hold > 0 ? "1" : "0"
      }
      if (peak > (highest.get(key) ?? 0)) highest.set(key, peak)
      const most = highest.get(key) ?? 0
      if (texts.get(strip) !== most) {
        texts.set(strip, most)
        strip.querySelector<HTMLElement>("[data-peak]")!.textContent = peakText(most, language)
      }
      if (peak > 1 && !useClipped.getState().keys.has(key)) useClipped.setState(({ keys }) => ({ keys: new Set(keys).add(key) }))
    }
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  return () => cancelAnimationFrame(frame)
}
