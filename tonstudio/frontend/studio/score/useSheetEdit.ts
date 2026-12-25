import { useEffect, useMemo, useRef, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { span, tickOf } from "../../edit/noteEdits"
import type { SongScore } from "../../score/songScore"
import { rowName } from "../beat/drumNames"
import { erase } from "../piano/noteActions"
import { clearNotes, useNoteSelection } from "../piano/noteSelection"
import { useStudio } from "../store"
import { barOf, chosenOn, pickHead, push, roundOf, type Push } from "./sheetEdits"
import type { SheetHand } from "./sheetHand"
import type { HandTexts } from "./sheetPage"
import { gridStep, say as setSaid, setPen, usedPitch, useSheetTool } from "./sheetTool"
import { stretchOnSheet, type Written } from "./sheetWrite"
import type { SheetCursor } from "./sheetCursor"
import type { SheetView } from "./sheetView"

export interface SheetEdit {
  /** Klick aufs Papier: wählt den Kopf oder hebt die Auswahl auf. Ergibt, wohin der Song springt, `null`: nirgendwohin, `undefined`: Dort ist kein Kopf. */
  pick(x: number, y: number, more: boolean): number | null | undefined
  /** `true`: Die Taste galt den ausgewählten Noten. */
  keyDown(e: KeyboardEvent): boolean
  texts: HandTexts
}

/** Weg einer Pfeiltaste, `null`: keine für ausgewählte Noten */
function pushOf(code: string, shift: boolean, alt: boolean): Push | null {
  const direction = code === "ArrowUp" || code === "ArrowRight" ? 1 : -1
  if (code === "ArrowUp" || code === "ArrowDown") return shift ? { semitones: 12 * direction } : alt ? { semitones: direction } : { steps: direction }
  return (code === "ArrowLeft" || code === "ArrowRight") && alt && !shift ? { time: direction } : null
}

/** Auswahl und Tasten für die Noten auf dem Blatt. `said`: was ein Vorleseprogramm zuletzt sagen soll, `say` setzt es */
export function useSheetEdit(view: SheetView | null, cursor: SheetCursor | null, hand: SheetHand | null, score: SongScore): { edit: SheetEdit; said: string; say: (text: string) => void } {
  const { t, i18n } = useTranslation("tonstudio")
  const said = useSheetTool((s) => s.said)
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
    const refusal = (why: Written) => t(why === "frozen" ? "edit_hint_frozen" : why === "none" || why === "done" ? "score_edge" : `edit_hint_${why}`)
    const texts: HandTexts = {
      name: (pitch, drums) => rowName(Math.min(127, Math.max(0, pitch)), drums, i18n.language),
      changed: (tick) => {
        const now = chosenOn(score)
        if (now) clicked.current = { partId: now.part.id, round: Math.max(0, Math.floor((tick - now.part.tick_start + now.part.offset) / now.pattern.length)) }
        setSaid(describe())
      }, refused: (why) => setSaid(refusal(why)), cancelled: () => setSaid(t("score_cancelled")),
    }
    return {
      texts,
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
        usedPitch(hit.head.trackId, hit.head.pitch)
        setSaid(describe())
        return more ? null : hit.tick
      },
      keyDown: (e) => {
        const { code } = e
        // Während eines Zugs gilt nur Esc, die Leertaste bleibt Play.
        if (hand?.dragging) {
          if (code !== "Space") e.preventDefault()
          if (code === "Escape") hand.cancel()
          return true
        }
        if (e.ctrlKey || e.metaKey) return false
        // Auch ohne Auswahl: Im Browser hieße das „Seite zurück“.
        if (e.altKey && (code === "ArrowLeft" || code === "ArrowRight")) e.preventDefault()
        const plain = !e.altKey && !e.shiftKey, { pen } = useSheetTool.getState()
        if (plain && (code === "KeyB" || (pen && (code === "Enter" || code === "NumpadEnter")))) {
          e.preventDefault()
          if (e.repeat) return true
          if (code !== "KeyB") hand?.enter()
          else {
            setPen(!pen)
            setSaid(t(pen ? "score_tool_select_on" : "score_tool_pen_on"))
          }
          return true
        }
        const now = view && chosenOn(score), { refused } = useStudio.getState()
        if (!now) return false
        /** Eine eingefrorene Spur lässt keine Änderung zu, der Hinweis dazu steht schon da. */
        const tell = (text: () => string) => setSaid(useStudio.getState().refused !== refused ? t("edit_hint_frozen") : text())
        if (e.shiftKey && !e.altKey && (code === "ArrowLeft" || code === "ArrowRight")) {
          e.preventDefault()
          const done = stretchOnSheet(score, gridStep(grid) * (code === "ArrowRight" ? 1 : -1))
          setSaid(done === "done" ? t("score_length", { sixteenths: ((chosenOn(score)?.notes.values().next().value?.[1] ?? 0) / 120).toLocaleString(i18n.language, { maximumFractionDigits: 1 }) }) : refusal(done))
          return true
        }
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
  }, [view, cursor, hand, score, t, i18n.language])
  useEffect(() => { if (hand) hand.texts = edit.texts }, [hand, edit])
  return { edit, said, say: setSaid }
}
