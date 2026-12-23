import { useTranslation } from "react-i18next"

/** Urheberhinweis aus einer MIDI-Datei. Fremdtext: immer nur als Text. */
export function CopyrightNote({ text }: { text: string }) {
  const { t } = useTranslation("tonstudio")
  return (
    <section className="rounded-[4px] border border-amber-300/30 bg-amber-300/10 px-3 py-2">
      <h3 className="text-xs font-bold text-amber-200">{t("copyright")}</h3>
      <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-line break-words text-sm text-[#e8eef8]">{text}</p>
      <p className="mt-1 text-xs text-[#9aa7bc]">{t("copyright_hint")}</p>
    </section>
  )
}
