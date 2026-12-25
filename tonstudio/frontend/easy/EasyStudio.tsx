import { Check } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { EditNotice } from "../studio/EditNotice"
import { failureText } from "../studio/failure"
import { close as closePlayer, setLoop, usePlayer } from "../studio/player"
import { setPlacing } from "../studio/produce/produceStore"
import { SaveState } from "../studio/SaveState"
import { useStudio } from "../studio/store"
import { UndoButtons } from "../studio/UndoButtons"
import type { Song } from "../types"
import { BottomBar } from "./BottomBar"
import { closeSong, enterEasy, openPads, openSong, useEasy } from "./easyStore"
import { FinishStep } from "./FinishStep"
import { ALERT, BUTTON, SOFT } from "./look"
import { MoreDialog, type More } from "./MoreDialog"
import { PadsPage } from "./PadsPage"
import { PartsStep } from "./PartsStep"
import type { EasyGoal } from "./StartPage"
import { StyleStep } from "./StyleStep"
import { VolumeStep } from "./VolumeStep"

export const STEPS = ["style", "parts", "volume", "finish"] as const
export type Step = (typeof STEPS)[number]
export type EasyPage = Step | "pads"

export interface EasyProps {
  projectId: string
  goal: EasyGoal
  /** IDs der vorhandenen Songs */
  known: readonly string[]
  onHome: () => void
  onStudio: () => void
  onChanged: () => void
}

const forPads = (song: Song | null) => song !== null && song.sections.length === 0 && song.tracks.some((t) => t.slots)

/** Der einfache Weg: ein Schritt je Seite. Unten links immer Anhören und Stopp, unten rechts immer Weiter. */
export function EasyStudio({ projectId, goal, known, onHome, onStudio, onChanged }: EasyProps) {
  const { t, i18n } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const { error } = useEasy()
  const trouble = usePlayer((s) => s.error)
  const [page, setPage] = useState<EasyPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [more, setMore] = useState(false)
  const head = useRef<HTMLHeadingElement>(null)
  const why = (e: unknown) => failureText(e, i18n.language, t("offline"))

  // Beim Verlassen ist Ruhe. Fertige KI-Aufnahmen bleiben hier neben dem Song, statt ihn zu überdecken.
  useEffect(() => {
    const leave = enterEasy()
    setPlacing(false)
    return () => { leave(); setPlacing(true); closePlayer() }
  }, [])
  // Nur einmal beim Öffnen: `known` ändert sich, sobald hier ein Song entsteht.
  useEffect(() => {
    let gone = false
    const open = goal.to === "build" ? closeSong() : goal.to === "song" ? openSong(projectId, goal.id)
      : openPads(projectId, known, { title: t("easy_pads_song"), track: (id) => t(`easy_pad_${id}`), piece: (id) => t(`easy_piece_${id}`) })
    void open.then((ok) => {
      if (gone) return
      setLoop(null)
      if (ok) setPage(goal.to === "build" ? "style" : goal.to === "pads" || forPads(useStudio.getState().song) ? "pads" : "parts")
      else setFailed(true)
    })
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (page) head.current?.focus() }, [page])

  const home = () => { void useStudio.getState().flush(); onChanged(); onHome() }
  const at = page === null || page === "pads" ? -1 : STEPS.indexOf(page)
  const message = error && ("blocked" in error ? t("easy_blocked") : why(error.cause))
  return (
    <div data-easy={page ?? "opening"} className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
        <button type="button" data-home className={BUTTON} onClick={home}>‹ {t("easy_home")}</button>
        {page && song && <b className="min-w-0 truncate text-lg text-[#e8eef8]">{song.title}</b>}
        {page && song && <div className="ml-auto flex items-center gap-3"><SaveState onChanged={onChanged} /><UndoButtons /></div>}
      </header>
      {at >= 0 && (
        <nav aria-label={t("easy_steps")} className="grid shrink-0 grid-cols-4 gap-2 border-y border-[rgb(var(--hh-s-rand,52_66_92))] bg-[rgb(var(--hh-s-tief,14_20_31))] px-5 py-2">
          {STEPS.map((step, i) => (
            <button
              key={step} type="button" data-step={step} aria-current={i === at ? "step" : undefined} disabled={!song && i > 0} onClick={() => setPage(step)}
              className={`flex items-center justify-center gap-3 rounded-xl border px-1 py-2 text-lg outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60 max-md:flex-col max-md:gap-1 max-md:text-xs ${
                i === at ? "border-[#69d7ff] bg-[rgb(var(--hh-s-innen,36_48_71))] font-bold text-white" : `border-transparent ${SOFT} enabled:hover:text-white`}`}
            >
              <span aria-hidden className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border font-bold ${i === at ? "border-white bg-white text-[#08111c]" : i < at ? "border-emerald-600 bg-emerald-700 text-white" : "border-current"}`}>
                {i < at ? <Check size={18} strokeWidth={3} /> : i + 1}
              </span>
              {t(`easy_step_${step}`)}
            </button>
          ))}
        </nav>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-5">
          {message && <p role="alert" className={ALERT}>{message}</p>}
          {trouble !== null && <p role="alert" className={ALERT}>{why(trouble)}</p>}
          {failed && <button type="button" className={`${BUTTON} self-start`} onClick={onStudio}>{t("easy_to_studio")}</button>}
          {page === null && !failed && <p role="status" className={`text-lg ${SOFT}`}>{t("easy_opening")}</p>}
          {page && (
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 basis-80">
                <h1 ref={head} tabIndex={-1} className="text-3xl font-bold text-[#e8eef8] outline-none">{t(`easy_title_${page}`)}</h1>
                <p className={`mt-2 max-w-[70ch] text-lg ${SOFT}`}>{t(`easy_text_${page}`)}</p>
              </div>
              {song && <button type="button" data-more aria-haspopup="dialog" className={BUTTON} onClick={() => setMore(true)}>{t(`easy_more_${page}`)} ›</button>}
            </div>
          )}
          {page === "style" && <StyleStep projectId={projectId} onChanged={onChanged} />}
          {song && page === "parts" && <PartsStep song={song} onStudio={onStudio} />}
          {song && page === "volume" && <VolumeStep song={song} />}
          {song && page === "finish" && <FinishStep key={song.id} song={song} projectId={projectId} />}
          {song && page === "pads" && <PadsPage song={song} projectId={projectId} />}
        </div>
      </main>
      {page && <BottomBar page={page} song={song} next={at >= 0 && at < STEPS.length - 1 ? STEPS[at + 1] : null} onNext={setPage} />}
      {more && page && song && <MoreDialog page={page} song={song} onClose={() => setMore(false)} onPick={(pick: More) => { pick.prepare?.(song); onStudio() }} />}
      <EditNotice />
    </div>
  )
}
