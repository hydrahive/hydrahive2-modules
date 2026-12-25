import { Minus, Play, Plus, Square } from "lucide-react"
import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { setTempo } from "../edit/tempo"
import { editSong } from "../studio/blockActions"
import { songEnd } from "../studio/facts"
import { startScene } from "../studio/launchpad"
import { usePlayer } from "../studio/player"
import { useStudio } from "../studio/store"
import type { Song } from "../types"
import { isActive, stopSong, toggleSong } from "./easyStore"
import type { EasyPage, Step } from "./EasyStudio"
import { BUTTON, HALT, SOFT, STRONG } from "./look"

const TEMPO_STEP = 4
const TYPING = "input:not([type=range]), textarea, select, audio, [contenteditable=true]"

/** Bleibt auf jeder Seite gleich: links Anhören und Stopp, rechts Weiter. */
export function BottomBar({ page, song, next, onNext }: { page: EasyPage; song: Song | null; next: Step | null; onNext: (step: Step) => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const active = usePlayer(isActive), loading = usePlayer((s) => s.loading)
  const pads = page === "pads"
  const ready = song !== null && (pads ? song.tracks.some((x) => x.slots) : songEnd(song) > 0)

  // Nach einem Klick gehört die Leertaste Start und Stopp. Wer mit der Tabulatortaste auf einem Knopf steht, drückt damit diesen.
  const tabbed = useRef(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Tab") tabbed.current = true }
    const pointer = () => { tabbed.current = false }
    document.addEventListener("keydown", key, true)
    document.addEventListener("pointerdown", pointer, true)
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", pointer, true) }
  }, [])
  useEffect(() => {
    const mine = (e: KeyboardEvent) => e.code === "Space" && !e.ctrlKey && !e.metaKey && !e.altKey
      && !document.querySelector("[aria-modal='true']") && !(e.target instanceof Element && (e.target.closest(TYPING) || (tabbed.current && e.target.closest("button, a[href]"))))
    const down = (e: KeyboardEvent) => {
      if (!mine(e)) return
      e.preventDefault()
      if (!e.repeat && (ready || active)) go()
    }
    const up = (e: KeyboardEvent) => { if (mine(e)) e.preventDefault() }
    const go = () => (active ? stopSong() : pads ? startScene("A") : toggleSong())
    document.addEventListener("keydown", down)
    document.addEventListener("keyup", up)
    return () => { document.removeEventListener("keydown", down); document.removeEventListener("keyup", up) }
  }, [active, pads, ready])

  const tempo = (by: number) => editSong("tempo", (s) => setTempo(s, 0, Math.min(200, Math.max(50, Math.round(s.bpm) + by))), "easy_tempo")
  const state = loading ? t("easy_loading") : active ? (pads ? t("easy_pads_playing") : t("easy_playing")) : !song ? t("easy_choose_first") : t("easy_quiet")
  return (
    <footer className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-t border-[rgb(var(--hh-s-rand,52_66_92))] bg-[rgb(var(--hh-s-box,23_32_48))] py-3 pl-5 pr-20">
      <button
        type="button" data-main data-active={active} disabled={!ready && !active} className={`${active ? HALT : STRONG} flex min-h-14 min-w-56 items-center justify-center gap-3 max-sm:min-w-0 max-sm:flex-1`}
        onClick={() => (active ? stopSong() : pads ? startScene("A") : toggleSong())}
      >
        {active ? <Square size={18} aria-hidden fill="currentColor" /> : <Play size={18} aria-hidden fill="currentColor" />}
        {active ? t("easy_stop") : pads ? t("easy_play_pads") : t("easy_play")}
      </button>
      <p role="status" className="min-w-0 flex-1 text-base text-[#e8eef8] max-sm:hidden">
        {state}{song && <span className={`block text-sm ${SOFT} [@media(pointer:coarse)]:hidden`}>{t("easy_space")}</span>}
      </p>
      {song && page !== "finish" && (
        <div role="group" aria-label={t("easy_tempo")} className="flex items-center gap-2 text-base text-[#e8eef8] max-sm:hidden">
          <button type="button" aria-label={t("easy_slower")} title={t("easy_slower")} className={`${BUTTON} px-3`} onClick={() => tempo(-TEMPO_STEP)}><Minus size={18} aria-hidden /></button>
          <span data-tempo className="min-w-24 text-center tabular-nums">{t("easy_tempo")} {song.bpm.toLocaleString(i18n.language, { maximumFractionDigits: 0 })}</span>
          <button type="button" aria-label={t("easy_faster")} title={t("easy_faster")} className={`${BUTTON} px-3`} onClick={() => tempo(TEMPO_STEP)}><Plus size={18} aria-hidden /></button>
        </div>
      )}
      {next && (
        <button type="button" data-next disabled={!song} className={`${BUTTON} min-h-14 border-white px-6 text-lg font-bold max-sm:flex-1`} onClick={() => { void useStudio.getState().flush(); onNext(next) }}>
          {t("easy_next", { step: t(`easy_step_${next}`) })} ›
        </button>
      )}
    </footer>
  )
}
