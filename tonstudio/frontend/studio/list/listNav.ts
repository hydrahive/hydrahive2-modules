// Tastatur der Liste: Was eine Taste bedeutet und welches Feld als Nächstes kommt. Reine Funktionen.
import type { SongEvent } from "../../edit/eventFields"
import { canEdit, COLUMNS } from "./listText"

export interface ListSpot {
  row: number
  col: number
}
export interface Held {
  ctrl: boolean
  shift: boolean
}
/** `one`: nur diese Zeile ist gewählt. `range`: alles seit dem Anker. `keep`: Die Auswahl bleibt. */
export type ListAction = { do: "go"; to: ListSpot; choose: "one" | "range" | "keep" } | { do: "edit" | "delete" | "all" | "toggle" | "single" }

/** `null`: Die Taste gehört jemand anderem. `page`: Zeilen je Seite */
export function listKey(code: string, { ctrl, shift }: Held, { row, col }: ListSpot, rows: number, page: number): ListAction | null {
  const go = (to: number, column = col): ListAction => ({
    do: "go", to: { row: Math.max(0, Math.min(rows - 1, to)), col: Math.max(0, Math.min(COLUMNS.length - 1, column)) }, choose: shift ? "range" : ctrl ? "keep" : "one",
  })
  const across = (column: number): ListAction => ({ ...go(row, column), choose: "keep" } as ListAction)
  switch (code) {
    case "ArrowDown": return go(row + 1)
    case "ArrowUp": return go(row - 1)
    case "PageDown": return go(row + page)
    case "PageUp": return go(row - page)
    case "ArrowRight": return across(col + 1)
    case "ArrowLeft": return across(col - 1)
    case "Home": return ctrl ? { ...go(0), choose: shift ? "range" : "one" } as ListAction : across(0)
    case "End": return ctrl ? { ...go(rows - 1), choose: shift ? "range" : "one" } as ListAction : across(COLUMNS.length - 1)
    case "F2": case "Enter": case "NumpadEnter": return ctrl ? null : { do: "edit" }
    case "Delete": case "Backspace": return ctrl ? null : { do: "delete" }
    case "Escape": return { do: "single" }
    case "KeyA": return ctrl && !shift ? { do: "all" } : null
    case "Space": return ctrl ? { do: "toggle" } : null          // ohne Strg startet und stoppt sie
    default: return null
  }
}

/** Nächstes Feld, das sich ändern lässt, am Ende der Zeile in der nächsten. `null`: Hier ist Schluss. */
export function nextCell(list: readonly SongEvent[], { row, col }: ListSpot, direction: 1 | -1): ListSpot | null {
  for (let r = row, c = col + direction; r >= 0 && r < list.length; r += direction, c = direction > 0 ? 0 : COLUMNS.length - 1) {
    for (; c >= 0 && c < COLUMNS.length; c += direction) if (canEdit(list[r], COLUMNS[c])) return { row: r, col: c }
  }
  return null
}

/** Letzte Zeile, die an dieser Stelle schon begonnen hat, und die erste mit demselben Anfang. `null`: noch keine */
export function rowsAt(list: readonly SongEvent[], tick: number): { first: number; last: number } | null {
  const before = (limit: number, same: boolean) => {
    let low = 0, high = list.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (list[mid][0] < limit || (same && list[mid][0] === limit)) low = mid + 1
      else high = mid
    }
    return low
  }
  const last = before(tick, true) - 1
  return last < 0 ? null : { first: before(list[last][0], false), last }
}
