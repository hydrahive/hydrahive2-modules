// Was die Vorschau einer Regel in Worten zeigt. Reine Funktionen.
import type { SongEvent } from "../../edit/eventFields"
import { cellText, COLUMNS, type Column, type ListLook } from "../list/listText"
import type { Outcome } from "./logicalStore"

export interface Change {
  /** Stelle, Art und Ton des Ereignisses vorher, bei neuen nachher */
  what: string
  how: "changed" | "deleted" | "added"
  /** Nur Spalten, die danach anders aussehen */
  parts: { column: Column; before: string; after: string }[]
}

const nameOf = (x: SongEvent, look: ListLook) => [cellText(x, "tick", look), cellText(x, "kind", look), cellText(x, "number", look)].filter(Boolean).join(" ")

/** Die ersten Änderungen, je Block nach Zeit */
export function firstChanges(outcome: readonly Outcome[], look: ListLook, most: number): Change[] {
  const out: Change[] = []
  for (const { place, result } of outcome) {
    const here = { ...look, bars: place.bars }
    for (const x of result.hits) {
      if (out.length >= most) return out
      const now = result.changed.get(x)
      if (now === null) out.push({ what: nameOf(x, here), how: "deleted", parts: [] })
      else if (now) out.push({ what: nameOf(x, here), how: "changed", parts: COLUMNS.flatMap((column) => { const before = cellText(x, column, here), after = cellText(now, column, here); return before === after ? [] : [{ column, before, after }] }) })
    }
    for (const x of result.added) {
      if (out.length >= most) return out
      out.push({ what: nameOf(x, here), how: "added", parts: [] })
    }
  }
  return out
}

export interface Totals {
  all: number
  hits: number
  changed: number
  deleted: number
  added: number
  merged: number
}
/** Zusammengefallene Noten zählen nicht noch einmal als gelöscht. */
export function totalsOf(outcome: readonly Outcome[]): Totals {
  const sum: Totals = { all: 0, hits: 0, changed: 0, deleted: 0, added: 0, merged: 0 }
  for (const { pattern, place, result } of outcome) {
    let gone = 0
    for (const now of result.changed.values()) if (now === null) gone++
    sum.all += place.only ? place.only.size : pattern.notes.length + pattern.events.length
    sum.hits += result.hits.length
    sum.changed += result.changed.size - gone
    sum.deleted += gone - result.merged
    sum.added += result.added.length
    sum.merged += result.merged
  }
  return sum
}
