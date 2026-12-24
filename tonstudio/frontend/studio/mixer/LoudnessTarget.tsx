import { useTranslation } from "react-i18next"
import { setLoudnessTarget } from "../../edit/groups"
import { PICK } from "../piano/ToolWindow"
import { Slider } from "../Slider"
import { useStudio } from "../store"
import { levelText, TARGET_IDS, TARGET_MAX, TARGET_MIN, TARGET_START, targetId, TARGETS, type TargetId } from "./loudnessModel"

/** Zielwert der Lautheit: übliche Vorgaben und Regler. Steht im Mischpult und beim Exportieren. */
export function LoudnessTarget({ className = "" }: { className?: string }) {
  const { t, i18n } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const target = useStudio((s) => s.song?.master.loudness_lufs ?? TARGET_START)
  return (
    <>
      <select
        data-target aria-label={t("loudness_target_pick")} title={t("loudness_target_hint")} value={targetId(target)} className={`${PICK} ${className} w-full`}
        onChange={(e) => change("loudness_target", (s) => setLoudnessTarget(s, TARGETS[e.target.value as TargetId]))}
      >
        <option value="" disabled>{t("loudness_target_own")}</option>
        {TARGET_IDS.map((id) => <option key={id} value={id}>{t(`loudness_target_${id}`)}</option>)}
      </select>
      <Slider
        label={t("loudness_target")} value={target} min={TARGET_MIN} max={TARGET_MAX} step={0.5} reset={TARGET_START} spoken={`${levelText(target, i18n.language)} LUFS`} shown={levelText(target, i18n.language)}
        hint={t("loudness_target_hint")} className="min-w-0 flex-1" onChange={(lufs) => change("loudness_target", (s) => setLoudnessTarget(s, lufs), "loudness_target")}
      />
    </>
  )
}
