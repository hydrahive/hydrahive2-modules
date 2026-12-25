import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import type { SongScore } from "../../score/songScore"
import { useNoteSelection } from "../piano/noteSelection"
import { useStudio } from "../store"
import { chosenOn, timesUsed } from "./sheetEdits"

/** Sagt bei ausgewählten Noten, dass eine Änderung an mehreren Stellen im Song gilt. */
export function SharedHint({ score }: { score: SongScore }) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const { patternId, chosen } = useNoteSelection()
  // Beim Zeichnen meldet jedes Blatt seinen Fortschritt: Gerechnet wird nur, wenn sich Song, Auswahl oder Noten geändert haben.
  const count = useMemo(() => (song && chosen.size > 0 && chosenOn(score) ? timesUsed(song, patternId) : 0), [song, patternId, chosen, score])
  if (count < 2) return null
  return (
    <p role="status" data-score-shared className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-[4px] bg-[#163248] px-2 py-1 text-xs text-[#fbbf24]">
      {t("score_shared", { count })}
    </p>
  )
}
