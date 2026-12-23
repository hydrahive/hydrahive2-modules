// Pegelanzeige je Spur. Schreibt je Bild direkt in die Seite, ohne React, und nur solange etwas läuft.
import { level } from "./player"

/** Unteres und oberes Ende der Anzeige in dB */
const [LOW, HIGH] = [-54, 6]
/** So schnell fällt die Anzeige, in Anteilen der Höhe je Sekunde. Steigen darf sie sofort. */
const FALL = 1.6

/** Höhe 0..1 zu einem Spitzenpegel (1 = Vollaussteuerung) */
export function meterHeight(peak: number): number {
  if (!(peak > 0)) return 0
  return Math.min(1, Math.max(0, (20 * Math.log10(peak) - LOW) / (HIGH - LOW)))
}

export const fallTo = (shown: number, now: number, seconds: number): number => Math.max(now, shown - FALL * seconds, 0)

/** Zeichnet die Balken `[data-meter]` in `root` (Wert: ID der Spur), bis die Rückgabe aufgerufen wird. Dann stehen sie auf 0. */
export function runMeters(root: HTMLElement): () => void {
  const shown = new Map<HTMLElement, number>()
  let frame = 0
  let last = performance.now()
  const draw = (now: number) => {
    const seconds = Math.max(0, now - last) / 1000
    last = now
    for (const bar of root.querySelectorAll<HTMLElement>("[data-meter]")) {
      const before = shown.get(bar) ?? 0
      const next = fallTo(before, meterHeight(level(bar.dataset.meter!)), seconds)
      if (next === before) continue
      shown.set(bar, next)
      bar.style.transform = `scaleY(${next.toFixed(3)})`
    }
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  return () => {
    cancelAnimationFrame(frame)
    for (const bar of shown.keys()) bar.style.transform = "scaleY(0)"
  }
}
