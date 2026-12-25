import { Volume2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { StudioDialog } from "../studio/StudioDialog"
import { usePlayer } from "../studio/player"
import { useStudio } from "../studio/store"
import { chooseStyle, isActive, isUntouched, styleOf, STYLES, useEasy, type Style } from "./easyStore"
import { BUTTON, CARD, SOFT, STRONG } from "./look"
import { trackKey } from "./trackNames"

/** Schritt 1: Ein Klick auf einen Stil legt den Song an und spielt ihn gleich. */
export function StyleStep({ projectId, onChanged }: { projectId: string; onChanged: () => void }) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const { busy } = useEasy()
  const active = usePlayer(isActive)
  /** Der Stil, für den gerade gefragt wird, ob der geänderte Song weg darf */
  const [asked, setAsked] = useState<Style | null>(null)
  const current = song ? styleOf(song.id) : undefined

  async function take(style: Style) {
    setAsked(null)
    const fresh = !song
    await chooseStyle(projectId, style, (x) => t(`easy_song_${x}`), (name) => { const key = trackKey(name); return key ? t(`easy_track_${key}`) : name })
    if (fresh) onChanged()
  }
  const pick = (style: Style) => (song && !isUntouched(song) ? setAsked(style) : void take(style))
  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {STYLES.map((style) => {
          const on = current === style
          return (
            <li key={style}>
              <button
                type="button" data-style={style} aria-pressed={on} disabled={busy} onClick={() => pick(style)}
                className={`${CARD} flex h-full w-full flex-col gap-1 border-2 p-5 ${on ? "border-white bg-[rgb(var(--hh-s-innen,36_48_71))]" : ""}`}
              >
                <span className="flex w-full items-center justify-between gap-2"><b className="text-xl text-[#e8eef8]">{t(`easy_style_${style}`)}</b>{on && active && <Volume2 size={22} aria-hidden className="text-[#69d7ff]" />}</span>
                <span className={`text-base ${SOFT}`}>{t(`easy_style_about_${style}`)}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {asked && (
        <StudioDialog
          title={t("easy_replace_title")} onClose={() => setAsked(null)}
          footer={<><button type="button" className={BUTTON} onClick={() => setAsked(null)}>{t("easy_replace_no")}</button><button type="button" data-replace className={STRONG} onClick={() => void take(asked)}>{t("easy_replace_yes")}</button></>}
        >
          <p className="text-base text-[#e8eef8]">{t("easy_replace_text")}</p>
        </StudioDialog>
      )}
    </>
  )
}
