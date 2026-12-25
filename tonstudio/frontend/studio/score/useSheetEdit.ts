import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { span, tickOf } from "../../edit/noteEdits"
import type { SongScore } from "../../score/songScore"
import { rowName } from "../beat/drumNames"
import { erase } from "../piano/noteActions"
import { clearNotes, useNoteSelection } from "../piano/noteSelection"
import { useStudio } from "../store"
import { barOf, chosenOn, pickHead, push, roundOf, type Push } from "./sheetEdits"
import type { SheetCursor } from "./sheetCursor"
import type { SheetView } from "./sheetView"

export interface SheetEdit {
  /** Klick aufs Papier: wählt den Kopf oder hebt die Auswahl auf. Ergibt, wohin der Song springt, `null`: nirgendwohin, `undefined`: Dort ist kein Kopf. */
  pick(x: number, y: number, more: boolean): number | null | undefined
  /** `true`: Die Taste galt den ausgewählten Noten. */
  keyDown(e: KeyboardEvent): boolean
}

/** Weg einer Pfeiltaste, `null`: keine für ausgewählte Noten */
function pushOf(code: string, shift: boolean, alt: boolean): Push | null {
  const direction = code === "ArrowUp" || code === "ArrowRight" ? 1 : -1
  if (code === "ArrowUp" || code === "ArrowDown") return shift ? { semitones: 12 * direction } : alt ? { semitones: direction } : { steps: direction }
  return (code === "ArrowLeft" || code === "ArrowRight") && alt && !shift ? { time: direction } : null
}

/** Auswahl und Tasten für die Noten auf dem Blatt. `said`: was ein Vorleseprogramm zuletzt sagen soll, `say` setzt es */
export function useSheetEdit(view: SheetView | null, cursor: SheetCursor | null, score: SongScore): { edit: SheetEdit; said: string; say: (text: string) => void } {
  const { t, i18n } = useTranslation("tonstudio")
  const [said, setText] = useState("")
  /** Zweimal derselbe Text wäre keine Änderung, und ein Vorleseprogramm bliebe still. */
  const setSaid = useCallback((text: string) => setText((before) => (before === text ? `${text}\u00a0` : text)), [])
  /** Der angeklickte Durchlauf eines Blocks. Die Note selbst gibt es nur einmal, angesagt wird der Takt, in dem geklickt wurde. */
  const clicked = useRef({ partId: "", round: 0 })

  // Auch was in der Pianorolle gewählt wird oder nach Rückgängig wieder gilt, ist auf dem Blatt farbig.
  useEffect(() => {
    if (!view) return
    const show = () => view.choose(useNoteSelection.getState().chosen, useStudio.getState().song)
    show()
    return useNoteSelection.subscribe(show)
  }, [view])

  const edit = useMemo((): SheetEdit => {
    const { grid, tonality } = score
    /** Eine Note mit Namen und Takt, mehrere als Zahl */
    const describe = () => {
      const now = chosenOn(score)
      if (!now) return t("score_none_chosen")
      const { notes, track } = now, count = notes.size, [first] = notes
      const name = rowName(Math.min(127, Math.max(0, first[2] + track.transpose)), track.instrument.drums, i18n.language)
      return count > 1 ? t("notes_selected", { count }) : t("score_chosen", { name, bar: barOf(now, clicked.current.partId === now.part.id ? clicked.current.round : 0) })
    }
    return {
      pick: (x, y, more) => {
        const hit = view?.headAt(x, y)
        if (!hit) {
          if (!more && useNoteSelection.getState().chosen.size > 0) {
            clearNotes()
            setSaid(t("score_none_chosen"))
          }
          return undefined
        }
        pickHead(hit.head, more)
        const [source] = hit.head.sources, { song } = useStudio.getState()
        if (source && song) clicked.current = { partId: source.part.id, round: roundOf(hit.head, song.patterns, hit.tick) }
        setSaid(describe())
        return more ? null : hit.tick
      },
      keyDown: (e) => {
        const { code } = e
        if (e.ctrlKey || e.metaKey) return false
        // Auch ohne Auswahl: Im Browser hieße das „Seite zurück“.
        if (e.altKey && (code === "ArrowLeft" || code === "ArrowRight")) e.preventDefault()
        const now = view && chosenOn(score), { refused } = useStudio.getState()
        if (!now) return false
        /** Eine eingefrorene Spur lässt keine Änderung zu, der Hinweis dazu steht schon da. */
        const tell = (text: () => string) => setSaid(useStudio.getState().refused !== refused ? t("edit_hint_frozen") : text())
        const way = pushOf(code, e.shiftKey, e.altKey)
        if (way) {
          const before = span([...now.notes], tickOf)[0], moved = push(now, way, tonality, grid)
          if (moved && !cursor?.following) view?.reveal()
          const after = chosenOn(score)
          tell(() => moved ? `${describe()}${after && span([...after.notes], tickOf)[0] !== before ? `, ${t(way.time === 1 ? "score_later" : "score_earlier")}` : ""}` : t("score_edge"))
        } else if (e.altKey || e.shiftKey) return false
        else if (code === "Delete" || code === "Backspace") {
          erase(now.part.pattern_id, now.notes)
          tell(() => t("score_deleted", { count: now.notes.size }))
        } else if (code === "Escape") {
          clearNotes()
          setSaid(t("score_none_chosen"))
        } else return false
        e.preventDefault()
        return true
      },
    }
  }, [view, cursor, score, setSaid, t, i18n.language])
  return { edit, said, say: setSaid }
}
