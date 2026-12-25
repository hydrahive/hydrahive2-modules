import { useTranslation } from "react-i18next"
import { fmtDuration } from "../api"
import { EXAMPLE, TEMPLATES, type TemplateInfo } from "../templates"
import type { SongStart } from "./importStore"

const card = "flex h-full w-full flex-col gap-1 rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] p-3 text-left hover:border-[#69d7ff]/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#69d7ff] disabled:opacity-50"
const seconds = ({ bars, bpm }: TemplateInfo) => (bars * 4 * 60) / bpm

/** Womit ein neuer Song beginnt: Beispielsong, leer oder eine Vorlage. Ein Klick genügt. */
export function StartChoices({ busy, onStart }: { busy: boolean; onStart: (start: SongStart) => void }) {
  const { t } = useTranslation("tonstudio")
  const facts = (x: TemplateInfo) => [`${x.bpm} BPM`, fmtDuration(seconds(x)), t("song_tracks", { count: x.tracks })].join(" · ")
  const choice = (id: SongStart, info?: TemplateInfo) => (
    <li key={id}>
      <button type="button" data-start={id} disabled={busy} onClick={() => onStart(id)} className={card}>
        <span className="text-sm font-bold text-[#e8eef8]">{t(`template_${id}`)}</span>
        <span className="text-xs text-[#9aa7bc]">{t(`template_about_${id}`)}</span>
        {info && <span className="mt-auto pt-1 text-[11px] text-[#69d7ff]">{facts(info)}</span>}
      </button>
    </li>
  )
  return (
    <div className="flex w-full flex-col gap-3 text-left">
      <ul className="grid gap-2 sm:grid-cols-2">
        {choice("example", EXAMPLE)}
        {choice("blank")}
      </ul>
      <h3 className="text-xs font-bold text-[#9aa7bc]">{t("templates")}</h3>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{TEMPLATES.map((x) => choice(x.id, x))}</ul>
    </div>
  )
}
