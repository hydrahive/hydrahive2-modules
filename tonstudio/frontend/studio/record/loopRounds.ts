// Loop-Aufnahme hören: Fertige Runden klingen ab der nächsten Runde mit, obwohl der Song sich erst beim Stopp ändert.
//
// Der Ablaufplaner hat beim Loop-Sprung schon ein Stück der neuen Runde geplant. Deshalb kommt das Gespielte kurz vor dem
// Sprung dazu und gleich danach noch einmal vollständig. Was schon klang, plant der Planer nicht noch einmal: Es liegt vor
// der Stelle, bis zu der er geplant hat. Nur beim Rücken ans Raster könnte eine Note dahinter landen und doppelt klingen,
// solche warten auf das zweite Mal.
import { secondIn, type Span, type Timeline } from "../../engine/timeline"
import type { RecordGrid } from "../../edit/recordRound"

/** So lange vor dem Sprung wird umgelegt: mehr als die Vorausschau des Planers */
const EARLY_S = 0.4

export interface RoundUpdate {
  /** Bis zu dieser Uhrzeit zählt das Gespielte */
  end: number
  /** Anschläge ab dieser Uhrzeit bleiben noch weg */
  before: number
}

export class LoopRounds {
  private seen: Span | null = null
  private prepared: Span | null = null
  private readonly grid: RecordGrid | undefined
  /** Sekunden, um die Gespieltes nach hinten rückt (negativer Ausgleich) */
  private readonly late: number

  constructor(grid: RecordGrid | undefined, delayMs: number) {
    this.grid = grid
    this.late = Math.max(0, -delayMs / 1000)
  }

  /** Nach jedem Planen aufrufen. `null`: nichts zu tun */
  step(line: Timeline, now: number): RoundUpdate | null {
    if (now < line.start) return null
    const here = line.spanAt(now)
    if (this.seen !== here) {
      // Auch wer von Hand zurückspringt, soll das Gespielte hören.
      const moved = here.jump || (this.seen !== null && here.at === line.start)
      this.seen = here
      if (moved) return { end: here.at, before: Infinity }
    }
    if (this.prepared === here || here.until - now > EARLY_S) return null
    this.prepared = here
    return { end: now, before: now - this.late - this.gridSeconds(here, now) }
  }

  /** Länge eines Rasterschritts an dieser Stelle: So weit kann eine Note höchstens rücken. */
  private gridSeconds(span: Span, now: number): number {
    if (!this.grid) return 0
    const second = secondIn(span, now)
    const tick = span.clock.toTicks(second)
    return second - span.clock.toSeconds(Math.max(0, tick - this.grid.step * (this.grid.dotted ? 1.5 : 1)))
  }
}
