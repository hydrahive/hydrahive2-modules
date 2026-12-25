import { MousePointer2, Pencil } from "lucide-react"
import type { MouseEvent, ReactNode } from "react"
import { useTranslation } from "react-i18next"
import type { SongScore } from "../../score/songScore"
import { chosenOn } from "./sheetEdits"
import { BASES, say, setPen, setValue, useSheetTool, valueName, valueTicks, type NoteValue } from "./sheetTool"
import { setLength } from "./sheetWrite"

/** Nach einem Mausklick gelten die Tasten wieder dem Blatt. Mit der Tastatur bleibt der Fokus am Knopf. */
function backToSheet(e: MouseEvent): void {
  if (e.detail > 0) document.querySelector<HTMLElement>("[data-score] [role=region]")?.focus({ preventScroll: true })
}

function Toggle({ on, label, hint, onClick, children }: { on: boolean; label: string; hint: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button" aria-pressed={on} aria-label={label} title={hint} onClick={(e) => { onClick(); backToSheet(e) }}
      className={`flex items-center gap-1 rounded-[4px] px-1.5 py-1 font-bold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff] ${on ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:text-[#e8eef8]"}`}
    >{children}</button>
  )
}

/** Auswählen oder Stift, dazu der Notenwert. Mit „Auswählen“ bekommen ausgewählte Noten die Länge gleich mit. */
export function NoteTools({ score }: { score: SongScore | null }) {
  const { t } = useTranslation("tonstudio")
  const { pen, value } = useSheetTool()
  function pick(next: NoteValue) {
    setValue(next)
    // Beim Schreiben ist die letzte Note noch ausgewählt, der neue Wert gilt aber der nächsten.
    if (pen || !score || !chosenOn(score)) return say(`${t("score_value")} ${valueName(next)}`)
    const done = setLength(score, valueTicks(next))
    say(done === "frozen" ? t("edit_hint_frozen") : done === "score_drums" ? t("edit_hint_score_drums") : `${t("score_value")} ${valueName(next)}`)
  }
  const kind = (own: "dotted" | "triplet") => pick({ ...value, kind: value.kind === own ? "plain" : own })
  return (
    <div data-note-tools className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <div role="group" aria-label={t("score_tools")} className="flex">
        <Toggle on={!pen} label={t("score_select")} hint={t("score_select_hint")} onClick={() => setPen(false)}><MousePointer2 size={13} aria-hidden /></Toggle>
        <Toggle on={pen} label={t("score_pen")} hint={t("score_pen_hint")} onClick={() => setPen(true)}><Pencil size={13} aria-hidden /></Toggle>
      </div>
      <div role="group" aria-label={t("score_value")} className="flex">
        {BASES.map((base) => <Toggle key={base} on={value.base === base} label={`1/${base}`} hint={t("score_value_hint")} onClick={() => pick({ ...value, base })}>{base === 1 ? "1" : `1/${base}`}</Toggle>)}
        <Toggle on={value.kind === "dotted"} label={t("score_dotted")} hint={t("score_dotted")} onClick={() => kind("dotted")}>•</Toggle>
        <Toggle on={value.kind === "triplet"} label={t("score_triplets")} hint={t("score_triplets")} onClick={() => kind("triplet")}>3</Toggle>
      </div>
    </div>
  )
}
