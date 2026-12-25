import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { EngineError } from "../../engine/errors"
import { songToScore, type SongScore } from "../../score/songScore"
import type { Song } from "../../types"
import { useLower } from "../lowerStore"
import { recall, remember } from "../memory"
import { useStudio } from "../store"
import { chosenTrack, useTrackChoice } from "../trackChoice"
import { parseTonality, setLook, useScoreLook } from "./scoreLook"
import { ScoreTools } from "./ScoreTools"
import { setPen, useSheetTool } from "./sheetTool"
import { Sheet } from "./Sheet"

/** Beim Bearbeiten wartet das Blatt, bis die Hand ruht (ms). Eine andere Auswahl zeigt es sofort. */
const CALM = 250

/** Reiter „Noten“: die gewählte Spur oder alle als Notenblatt. Der Song wird nur gelesen. `tools`: Platz für die Auswahl */
export function ScorePanel({ tools }: { tools: HTMLElement | null }) {
  const song = useStudio((s) => s.song)
  return song ? <Score key={song.id} song={song} tools={tools} /> : null
}

function Score({ song, tools }: { song: Song; tools: HTMLElement | null }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { whole, grid, zoom } = useScoreLook()
  /** Im normal hohen Feld gehört der Platz den Noten. */
  const title = useLower((s) => s.big)
  const pen = useSheetTool((s) => s.pen)
  const chosenId = useTrackChoice((s) => s.id)
  const track = chosenTrack(song, chosenId)
  const [keyText, setKeyText] = useState(() => recall(`score-key-${song.id}`))
  const [made, setMade] = useState<{ scope: string; score: SongScore | null; tooMany?: boolean } | null>(null)
  const scope = whole ? "all" : `track ${track?.id ?? ""}`
  const asked = `${scope} ${grid} ${keyText} ${pen}`
  const last = useRef(""), root = useRef<HTMLDivElement>(null)

  /** `spare`: mit dem leeren Takt für den Stift */
  const write = useCallback((spare: boolean) => songToScore(song, {
    trackId: whole ? null : track?.id ?? "", grid, tonality: parseTonality(keyText), spare, also: spare ? track?.id : undefined,
    trackName: (x) => x.name || t("track_unnamed"), sectionName: (s) => s.name || t(`kind_${s.kind}`),
  }), [song, whole, track?.id, grid, keyText, t])

  useEffect(() => {
    // Auch „sofort“ lässt erst die Seite zeichnen: Bei sehr großen Songs dauert das Umrechnen spürbar.
    const timer = window.setTimeout(() => {
      last.current = asked
      try {
        const score = write(pen)
        setMade({ scope, score })
      } catch (e) {
        if (!(e instanceof EngineError) || e.code !== "too_many_events") throw e
        setMade({ scope, score: null, tooMany: true })
      }
    }, last.current === asked ? CALM : 0)
    return () => window.clearTimeout(timer)
  }, [write, asked, scope, pen])

  function pickTonality(text: string) {
    remember(`score-key-${song.id}`, text)
    setKeyText(text)
  }

  const hasMidi = song.tracks.some((x) => x.kind === "midi"), score = made?.score ?? null
  const empty = !hasMidi ? "none" : !whole && track?.kind !== "midi" ? "audio" : made?.tooMany ? "many" : score?.notes === 0 && !pen ? "silent" : null
  const count = (n: number) => n.toLocaleString(i18n.language)
  const name = whole ? t("score_whole") : track?.name || t("track_unnamed")
  return (
    <div ref={root} data-score tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
      {tools && createPortal(<ScoreTools song={song} track={track} score={score} tonality={parseTonality(keyText)} onTonality={pickTonality} fresh={() => write(false)} />, tools)}
      {empty && (
        <div data-score-empty={empty} className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-4 text-center">
          <div>
            <p className="text-sm font-black text-[#e8eef8]">{t(`score_empty_${empty}`)}</p>
            <p className="mt-1 text-sm text-[#9aa7bc]">{t(`score_empty_${empty}_text`)}</p>
            {empty === "silent" && <CockpitButton className="mt-3 mr-2" tone="primary" onClick={() => { root.current?.focus(); setPen(true) }}>{t("score_write")}</CockpitButton>}
            {hasMidi && !whole && empty !== "many" && <CockpitButton className="mt-3" onClick={() => { root.current?.focus(); setLook({ whole: true }) }}>{t("score_show_whole")}</CockpitButton>}
          </div>
        </div>
      )}
      {!empty && score?.cut && <p role="status" className="shrink-0 px-3 py-1 text-xs text-[#fbbf24]">{t("score_cut", { bars: count(score.bars.length) })}</p>}
      {!empty && made && score && <Sheet scope={made.scope} score={score} zoom={zoom} title={title} label={t("score_label", { name, notes: count(score.notes), bars: count(score.bars.length) })} />}
    </div>
  )
}
