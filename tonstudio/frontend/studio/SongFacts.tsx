import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { fmtDuration } from "../api"
import type { Song } from "../types"
import { CopyrightNote } from "./CopyrightNote"
import { songSeconds } from "./facts"

/** Angaben zum Stück samt Urheberhinweis. Steht in der Übersicht, bis dort die Zeitachse entsteht. */
export function SongFacts({ song }: { song: Song }) {
  const { t, i18n } = useTranslation("tonstudio")
  const seconds = useMemo(() => songSeconds(song), [song])
  const changes = song.tempo_map.length - 1
  const tempo = `${song.bpm.toLocaleString(i18n.language, { maximumFractionDigits: 2 })} BPM`
  const facts: [string, string][] = [
    [t("fact_tempo"), changes > 0 ? `${tempo} (${t("fact_tempo_changes", { count: changes })})` : tempo],
    [t("fact_signature"), song.time_signature],
    [t("fact_key"), song.key ?? ""],
    [t("fact_length"), fmtDuration(seconds)],
    [t("fact_sections"), song.sections.map((s) => s.name || s.kind).join(", ")],
    [t("fact_file"), song.score.file_name ?? ""],
  ]
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-[#9aa7bc]">{t("overview_soon")}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        {facts.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="contents"><dt className="text-[#9aa7bc]">{label}</dt><dd className="break-words text-[#e8eef8]">{value}</dd></div>
        ))}
      </dl>
      {song.score.copyright && <CopyrightNote text={song.score.copyright} />}
    </div>
  )
}
