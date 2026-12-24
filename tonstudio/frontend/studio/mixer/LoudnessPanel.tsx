import { memo, useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { setLoudnessTarget } from "../../edit/groups"
import { PICK } from "../piano/ToolWindow"
import { Slider } from "../Slider"
import { useStudio } from "../store"
import { ResetButton } from "./fxParts"
import { distanceTo, levelText, TARGET_IDS, TARGET_MAX, TARGET_MIN, TARGET_START, targetId, TARGETS, type TargetId } from "./loudnessModel"
import { NOTHING, runLoudness, type LoudnessRun } from "./loudnessRun"

/** Lautheit der Ausgabe neben der Summe, dazu der Zielwert. Die Messwerte gehen zehnmal je Sekunde direkt in die Seite, ohne React. */
export const LoudnessPanel = memo(function LoudnessPanel() {
  const { t, i18n } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const target = useStudio((s) => s.song?.master.loudness_lufs ?? TARGET_START)
  const root = useRef<HTMLDivElement>(null)
  const run = useRef<LoudnessRun | null>(null)
  const last = useRef(NOTHING)
  const paint = useRef(() => undefined as void)
  useEffect(() => {
    paint.current = () => {
      const { short, integrated, peak } = last.current
      const write = (name: string, text: string) => {
        const el = root.current?.querySelector<HTMLElement>(`[data-loudness-${name}]`)
        if (el && el.textContent !== text) el.textContent = text
      }
      write("now", `${levelText(short, i18n.language)} LUFS`)
      write("all", `${levelText(integrated, i18n.language)} LUFS`)
      write("peak", `${levelText(20 * Math.log10(peak), i18n.language)} dB`)
      const { kind, lu } = distanceTo(target, integrated)
      const amount = levelText(lu, i18n.language)
      write("words", kind === "none" ? t("loudness_none") : kind === "hit" ? t("loudness_hit") : kind === "louder" ? t("loudness_louder", { lu: amount }) : t("loudness_quieter", { lu: amount }))
    }
    paint.current()
  }, [target, t, i18n.language])
  useEffect(() => {
    const now = run.current = runLoudness((step) => { last.current = step; paint.current() })
    return () => now.dispose()
  }, [])
  const row = (label: string, hint: string, value: "now" | "all" | "peak") => (
    <div title={hint} className="flex items-baseline justify-between gap-1">
      <dt>{label}</dt>
      <dd className="whitespace-nowrap tabular-nums text-[#e8eef8]" {...{ [`data-loudness-${value}`]: "" }} />
    </div>
  )
  return (
    <div ref={root} role="group" aria-label={t("loudness")} data-loudness className="flex w-[148px] shrink-0 flex-col gap-1 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-kopf,31_42_61))] px-2 py-1 text-[11px] text-[#9aa7bc]">
      <div className="flex items-center justify-between">
        <b className="text-xs text-[#e8eef8]">{t("loudness")}</b>
        <ResetButton name={t("loudness")} disabled={false} onClick={() => run.current?.reset()} />
      </div>
      <dl className="flex flex-col">
        {row(t("loudness_now"), t("loudness_now_hint"), "now")}
        {row(t("loudness_all"), t("loudness_all_hint"), "all")}
        {row(t("loudness_peak"), t("loudness_peak_hint"), "peak")}
      </dl>
      <p data-loudness-words className="min-h-8 leading-4 text-[#e8eef8]" />
      <select
        data-target aria-label={t("loudness_target_pick")} title={t("loudness_target_hint")} value={targetId(target)} className={`${PICK} mt-auto w-full`}
        onChange={(e) => change("loudness_target", (s) => setLoudnessTarget(s, TARGETS[e.target.value as TargetId]))}
      >
        <option value="" disabled>{t("loudness_target_own")}</option>
        {TARGET_IDS.map((id) => <option key={id} value={id}>{t(`loudness_target_${id}`)}</option>)}
      </select>
      <Slider
        label={t("loudness_target")} value={target} min={TARGET_MIN} max={TARGET_MAX} step={0.5} reset={TARGET_START} spoken={`${levelText(target, i18n.language)} LUFS`} shown={levelText(target, i18n.language)}
        hint={t("loudness_target_hint")} className="min-w-0 flex-1" onChange={(lufs) => change("loudness_target", (s) => setLoudnessTarget(s, lufs), "loudness_target")}
      />
    </div>
  )
})
