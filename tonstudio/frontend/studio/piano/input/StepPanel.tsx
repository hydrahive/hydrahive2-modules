import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { placeText } from "../../../core/barText"
import { Slider } from "../../Slider"
import { useStudio } from "../../store"
import type { PianoController } from "../pianoController"
import { pitchName, VELOCITY, type Roll } from "../roll"
import { GridPick, Row } from "../ToolWindow"
import { enterBack, enterChord, enterRest, enterTie, followStep, pickStep, setCollect, startStep, stopStep, useStep } from "./stepStore"

/** Inhalt des Fensters „Schritt-Eingabe“. Sie läuft, solange es offen ist. */
export function StepPanel({ controller, roll }: { controller: PianoController; roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const signatures = useStudio((s) => s.song?.signature_map)
  const songId = useStudio((s) => s.song?.id)
  const { cursor, value, kind, velocity, collect, chord } = useStep()
  const patternId = roll.part.pattern_id

  useEffect(() => {
    const here = controller.playTick()
    const tick = here === null ? 0 : controller.cellAt(here).from
    if (useStep.getState().on) followStep(patternId, tick)
    else startStep(patternId, tick)
  }, [controller, patternId, songId])
  useEffect(() => stopStep, [])

  const full = cursor.tick >= roll.pattern.length
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p>{t("step_about")}</p>
      <Row label={t("step_place")}>
        <b role="status" data-step={cursor.tick} className={full ? "text-[#fbbf24]" : "tabular-nums text-[#e8eef8]"}>
          {full ? t("step_end") : placeText(signatures ?? [], Math.max(0, roll.origin + cursor.tick))}
        </b>
      </Row>
      <Row label={t("step_length")}><GridPick value={{ value, kind }} onChange={pickStep} /></Row>
      <Row label={t("lane_name_velocity")}>
        <Slider
          label={t("lane_name_velocity")} value={velocity} min={1} max={127} step={1} reset={VELOCITY} spoken={String(velocity)} shown={String(velocity)}
          hint={t("slider_reset")} className="w-28" onChange={(next) => pickStep({ velocity: next })}
        />
      </Row>
      <div className="flex gap-1.5">
        <CockpitButton className="px-2 py-1" title={`${t("step_rest_hint")} (0)`} onClick={enterRest}>{t("step_rest")}</CockpitButton>
        <CockpitButton className="px-2 py-1" title={`${t("step_tie_hint")} (T)`} onClick={enterTie}>{t("step_tie")}</CockpitButton>
        <CockpitButton className="px-2 py-1" title={`${t("step_back_hint")} (${t("key_backspace")})`} onClick={enterBack}>{t("step_back")}</CockpitButton>
      </div>
      <label className="flex min-h-6 items-center gap-1.5 text-[#e8eef8]" title={t("step_collect_hint")}>
        <input type="checkbox" checked={collect} onChange={(e) => setCollect(e.target.checked)} className="accent-[#69d7ff]" />{t("step_collect")}
      </label>
      {collect && (
        <div className="flex w-full items-center justify-between gap-2">
          <span role="status" className="text-[#fbbf24]">{chord.length > 0 ? chord.map(pitchName).join(" · ") : t("step_chord_empty")}</span>
          <CockpitButton className="shrink-0 px-2 py-1" title={`${t("step_chord")} (${t("piano_open_key")})`} onClick={enterChord}>{t("step_chord")}</CockpitButton>
        </div>
      )}
    </div>
  )
}
