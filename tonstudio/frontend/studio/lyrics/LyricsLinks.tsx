import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { LyricsBlock } from "../../core/lyrics"
import { suggestLinks } from "../../edit/lyricsLinks"
import type { Section } from "../../types"
import { PICK } from "../piano/ToolWindow"
import { linkSections } from "../sectionActions"

/** Welcher Abschnitt des Songs singt welchen Teil des Textes? */
export function LyricsLinks({ sections, blocks }: { sections: readonly Section[]; blocks: readonly LyricsBlock[] }) {
  const { t } = useTranslation("tonstudio")
  const marks = blocks.flatMap(({ mark, name }) => (mark === null ? [] : [{ mark, name }]))
  if (sections.length === 0) return <p>{t("lyrics_no_sections")}</p>
  const wanted = suggestLinks(sections, blocks), news = marks.length > 0 && sections.some((s) => wanted[s.id] !== s.lyrics_section)
  return (
    <div role="group" aria-label={t("lyrics_links")} data-lyrics-links className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <b className="text-[#e8eef8]">{t("lyrics_links")}</b>
        <CockpitButton className="px-1.5 py-0.5" title={t("lyrics_suggest_hint")} disabled={!news} onClick={() => linkSections(wanted)}>{t("lyrics_suggest")}</CockpitButton>
      </div>
      {marks.length === 0 && <p>{t("lyrics_no_marks")}</p>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        {[...sections].sort((a, b) => a.tick_start - b.tick_start).map(({ id, name, kind, lyrics_section }) => (
          <label key={id} className="flex min-w-0 items-center gap-1.5"><span className="min-w-0 flex-1 truncate" title={name || t(`kind_${kind}`)}>{name || t(`kind_${kind}`)}</span>
            <select value={lyrics_section ?? ""} onChange={(e) => linkSections({ [id]: e.target.value || null })} className={`${PICK} w-28`}>
              <option value="">{t("lyrics_no_link")}</option>
              {marks.map(({ mark, name }) => <option key={mark} value={mark}>{name}</option>)}
              {lyrics_section !== null && !marks.some((m) => m.mark === lyrics_section) && <option value={lyrics_section}>{t("lyrics_lost_link", { name: lyrics_section })}</option>}
            </select>
          </label>
        ))}
      </div>
    </div>
  )
}
