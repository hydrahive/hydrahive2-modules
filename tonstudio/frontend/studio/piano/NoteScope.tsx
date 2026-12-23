import { useTranslation } from "react-i18next"
import { useNoteSelection } from "./noteSelection"
import type { Roll } from "./roll"

/** Für welche Noten ein Befehl gilt: die ausgewählten, ohne Auswahl alle des Blocks */
export function NoteScope({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const count = useNoteSelection((s) => (s.patternId === roll.part.pattern_id ? s.chosen.size : 0))
  return (
    <span data-note-scope className={count > 0 ? "text-[#c8f2ff]" : "text-[#fbbf24]"}>
      {count > 0 ? t("scope_chosen", { count }) : t("scope_all", { count: roll.pattern.notes.length })}
    </span>
  )
}
