// Die gezeichneten Köpfe eines Blatts und die Noten dahinter: findet den Kopf unter der Maus und färbt ausgewählte direkt im Bild.
// Ohne React.
import type { NoteSet } from "../../edit/noteList"
import { headNear, type ScoreHead } from "../../score/heads"
import type { PageRange } from "../../score/pages"
import type { SongScore } from "../../score/songScore"
import type { Note } from "../../types"
import type { PaperHead } from "./osmd"

/** Ein Kopf reicht bei 100 % etwa 6 Pixel zur Seite und 5 nach oben. Etwas daneben gilt auch. */
const REACH = { wide: 10, high: 8 }
/** Auch in kleinen Ansichten noch zu treffen (Pixel) */
const LEAST = { wide: 8, high: 5 }

/** Kopf mit seiner Mitte auf dem Papier (Pixel) */
export interface PlacedHead extends ScoreHead {
  x: number
  y: number
}

export class PageHeads {
  private readonly paper: readonly PaperHead[]
  private readonly range: PageRange
  private score: SongScore
  /** Erst berechnet, wenn jemand fragt: Bei großen Songs ändert sich das Blatt oft, ohne dass etwas ausgewählt ist. */
  private known: Map<string, ScoreHead> | null = null
  private notes: Map<Note, PaperHead[]> | null = null
  private painted = new Set<Element>()

  constructor(paper: readonly PaperHead[], range: PageRange, score: SongScore) {
    this.paper = paper
    this.range = range
    this.score = score
  }

  /** Das Bild bleibt, die Noten kommen aus einem neuen Stand des Songs. */
  renew(score: SongScore): void {
    if (score === this.score) return
    this.score = score
    this.known = this.notes = null
  }

  private get heads(): Map<string, ScoreHead> {
    return this.known ??= this.score.heads(this.range.from, this.range.to)
  }

  /** Kopf an diesem Punkt des Blatts. Die Trefferfläche wächst mit der Größe. */
  at(x: number, y: number, zoom: number): PlacedHead | null {
    const hit = headNear(this.paper, x, y, Math.max(LEAST.wide, REACH.wide * zoom), Math.max(LEAST.high, REACH.high * zoom))
    const head = hit && this.heads.get(hit.id)
    return head ? { ...head, x: hit.x, y: hit.y } : null
  }

  /** Was hinter den gezeichneten Köpfen dieser Noten steht */
  behind(chosen: NoteSet): ScoreHead[] {
    return this.of(chosen).flatMap(({ id }) => this.heads.get(id) ?? [])
  }

  /** Alle Köpfe dieser Noten: angebundene Teile, Wiederholungen und Geister-Kopien gehören dazu. */
  of(chosen: NoteSet): PaperHead[] {
    if (chosen.size === 0) return []
    if (!this.notes) {
      this.notes = new Map()
      for (const head of this.paper) {
        for (const { note } of this.heads.get(head.id)?.sources ?? []) {
          const list = this.notes.get(note)
          if (list) list.push(head)
          else this.notes.set(note, [head])
        }
      }
    }
    const { notes } = this
    return [...chosen].flatMap((note) => notes.get(note) ?? [])
  }

  /** Die Farbe selbst steht in Sheet.tsx. */
  paint(chosen: NoteSet): void {
    const now = new Set(this.of(chosen).flatMap(({ el }) => (el ? [el] : [])))
    for (const el of this.painted) if (!now.has(el)) el.removeAttribute("data-chosen")
    for (const el of now) if (!this.painted.has(el)) el.setAttribute("data-chosen", "")
    this.painted = now
  }
}
