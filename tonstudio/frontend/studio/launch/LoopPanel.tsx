import { X } from "lucide-react"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { LOOP_BARS_MAX } from "../../edit/loops"
import { PAD_GAIN_MAX, PAD_GAIN_MIN } from "../../edit/pads"
import { displayName } from "../../libraryView"
import type { AudioLoop, AudioTrack, SlotName, Song } from "../../types"
import { SamplePicker } from "../beat/SamplePicker"
import { SampleWave } from "../beat/SampleWave"
import { findSample, useSamples } from "../beat/sampleStore"
import { Field } from "../Field"
import { Slider } from "../Slider"
import { useStudio } from "../store"
import { dropLoop, setLoopBars, setLoopFile, setLoopGain, showLoop, trimLoop, wholeLoop } from "./loopActions"
import { loopFit } from "./loopFit"

const isBars = (text: string) => /^\d{1,3}$/.test(text) && Number(text) >= 1 && Number(text) <= LOOP_BARS_MAX

/** Loop eines Pads: Datei wählen, zuschneiden, Takte und Lautstärke. Mit `key` je Pad benutzen. */
export function LoopPanel({ song, track, slot, loop }: { song: Song; track: AudioTrack; slot: SlotName; loop: AudioLoop | undefined }) {
  const { t, i18n } = useTranslation("tonstudio")
  const projectId = useStudio((s) => s.projectId)
  const { items, load } = useSamples()
  useEffect(() => void load(projectId), [load, projectId])
  const spot = { trackId: track.id, slot }
  const item = loop && findSample(items, loop.source_rel)
  const fit = loop && loopFit(song, loop, item?.duration ?? null)
  const gain = `${(loop?.gain_db ?? 0).toLocaleString(i18n.language, { signDisplay: "exceptZero", maximumFractionDigits: 1 })} dB`
  const shown = fit && { percent: fit.percent.toLocaleString(i18n.language) }
  return (
    <section aria-label={t("loop_of", { track: track.name || t("track_unnamed"), slot })} data-loop={slot} className="flex flex-col gap-2 rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] p-2">
      <div className="flex items-center gap-2">
        <b className="min-w-0 flex-1 truncate text-[#e8eef8]">{t("loop_of", { track: track.name || t("track_unnamed"), slot })}</b>
        <button type="button" aria-label={t("close")} title={t("close")} onClick={() => showLoop(null)} className="rounded-[4px] p-0.5 text-[#9aa7bc] outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-[#69d7ff]"><X size={14} aria-hidden /></button>
      </div>
      {!loop && <p>{t("loop_intro")}</p>}
      {loop && (
        <>
          <div className="flex items-center gap-2">
            <b className="min-w-0 flex-1 truncate text-[#c8f2ff]">{item ? displayName(item, (date) => t("song_from", { date })) : t("loop_file")}</b>
            <CockpitButton className="px-2 py-1" tone="danger" title={t("loop_clear_hint")} onClick={() => dropLoop(spot)}>{t("sample_clear")}</CockpitButton>
          </div>
          {items && !item && <p role="alert" className="text-[#fbbf24]">{t("loop_lost")}</p>}
          <Field label={t("loop_bars")} hint={t("loop_bars_hint")} value={`${loop.bars}`} valid={isBars} onCommit={(text) => setLoopBars(spot, Number(text))} onStep={(d, big) => setLoopBars(spot, loop.bars + d * (big ? 4 : 1))} />
          {fit && shown && (
            <p role="status" data-fit={fit.kind} className={fit.kind === "cut" || fit.kind === "gap" ? "text-[#fbbf24]" : ""}>
              {fit.kind === "exact" ? t("loop_exact") : fit.kind === "faster" ? t("loop_faster", shown) : fit.kind === "slower" ? t("loop_slower", shown) : fit.kind === "cut" ? t("loop_cut") : t("loop_gap")}
            </p>
          )}
          <Slider label={t("loop_gain")} value={loop.gain_db} min={PAD_GAIN_MIN} max={PAD_GAIN_MAX} step={0.5} reset={0} spoken={gain} shown={gain} hint={t("gain_hint")} className="w-full" onChange={(v) => setLoopGain(spot, v)} />
          {item && (
            <details>
              <summary className="cursor-pointer font-bold text-[#e8eef8]">{t("sample_range")}</summary>
              <div className="mt-1.5"><SampleWave key={loop.source_rel} range={loop} duration={item.duration} locked={false} onTrim={(edge, seconds, total) => trimLoop(spot, edge, seconds, total)} onWhole={() => wholeLoop(spot)} /></div>
            </details>
          )}
        </>
      )}
      <SamplePicker current={item} onPick={(chosen) => setLoopFile(spot, chosen)} />
    </section>
  )
}
