import { useTranslation } from "react-i18next"
import { PPQ } from "../../core/time"
import { MAX_STEPS, MIN_STEPS, stepTicks } from "../../edit/beat"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { PadWindow } from "../pads/PadWindow"
import type { Roll } from "../piano/roll"
import { Slider } from "../Slider"
import { SlotWindow } from "../slots/SlotWindow"
import { setSteps, setSwing } from "./beatActions"
import { BeatMenu } from "./BeatMenu"
import { SampleWindow } from "./SampleWindow"
import { fittingSteps, STEP_KINDS, stepsFor, stepValue } from "./beatModel"

const ALL_STEPS = Array.from({ length: MAX_STEPS - MIN_STEPS + 1 }, (_, i) => MIN_STEPS + i)

/** Block, Schrittzahl, Art und Swing des Beatcomputers */
export function BeatTools({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const { pattern, track, part } = roll
  const { steps, swing } = pattern.grid
  const id = part.pattern_id
  const name = pattern.name || t("piano_unnamed")
  const value = stepValue(pattern.length, steps)
  const fitting = fittingSteps(pattern.length)
  const others = ALL_STEPS.filter((n) => !fitting.includes(n))
  // Importierte Patterns dürfen andere Schrittzahlen haben, sie bleiben, bis man selbst eine wählt.
  if (steps < MIN_STEPS || steps > MAX_STEPS) others.unshift(steps)
  const label = (n: number) => {
    const v = stepValue(pattern.length, n)
    return v ? `${n} · ${v.value}${v.kind === "triplet" ? " T" : ""}` : `${n}`
  }
  const percent = Math.round(swing * 100)
  return (
    <div data-piano-tools className="flex w-full min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-[#9aa7bc]">
      <div className="flex min-w-0 grow basis-32 items-center justify-end gap-2">
        <span title={`${track.name || t("track_unnamed")} · ${name}`} className="min-w-0 truncate">
          <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: roll.color }} />
          {track.name || t("track_unnamed")} · <b className="text-[#e8eef8]">{name}</b>
        </span>
        {roll.others > 0 && <span className="min-w-0 truncate text-[#fbbf24]" title={`${t("piano_shared", { count: roll.others })}. ${t("piano_shared_hint")}`}>{t("piano_shared", { count: roll.others })}</span>}
        {stepTicks(pattern) > PPQ && <span className="shrink-0 text-[#fbbf24]" title={t("beat_long_hint")}>{t("beat_long")}</span>}
      </div>
      <PadWindow roll={roll} />
      <SlotWindow roll={roll} />
      <BeatMenu roll={roll} />
      <SampleWindow roll={roll} />
      <label title={t("beat_steps_hint")} className="flex items-center gap-1">{t("beat_steps")}
        <select
          value={steps} onChange={(e) => setSteps(id, Number(e.target.value))}
          className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-0.5 text-xs text-[#e8eef8]"
        >
          {fitting.length > 0 && <optgroup label={t("beat_steps_fitting")}>{fitting.map((n) => <option key={n} value={n}>{label(n)}</option>)}</optgroup>}
          <optgroup label={t("beat_steps_other")}>{others.map((n) => <option key={n} value={n}>{label(n)}</option>)}</optgroup>
        </select>
      </label>
      <div role="group" aria-label={t("grid_kind")} className="flex gap-0.5">
        {STEP_KINDS.map((kind) => {
          const next = stepsFor(pattern.length, steps, kind)
          const on = value?.kind === kind
          return (
            <CockpitButton
              key={kind} className="px-2 py-0.5" tone={on ? "primary" : "default"} aria-pressed={on} disabled={next === null}
              title={next === null ? t("beat_kind_none") : t("beat_kind_hint", { count: next })} onClick={() => { if (next !== null) setSteps(id, next) }}
            >{t(`grid_${kind}`)}</CockpitButton>
          )
        })}
      </div>
      <span className="flex items-center gap-1"><span aria-hidden>{t("quantize_swing")}</span>
        <Slider
          label={t("quantize_swing")} value={percent} min={0} max={100} step={1} reset={0} spoken={`${percent} %`} shown={`${percent} %`}
          hint={t("beat_swing_hint")} className="w-24" onChange={(v) => setSwing(id, v / 100)}
        />
      </span>
    </div>
  )
}
