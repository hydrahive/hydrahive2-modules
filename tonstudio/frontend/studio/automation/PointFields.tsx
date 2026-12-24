import { useLayoutEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { barAt } from "../../core/bars"
import { parsePlace, placeText } from "../../core/barText"
import { PPQ } from "../../core/time"
import type { AutomationPoint } from "../../edit/automationModel"
import type { SignaturePoint } from "../../types"
import { Field } from "../Field"
import { deleteChosen, fitShift, holdPoints, movePointsBy, nudgeTime, setValues, type CurveSpot } from "./automationActions"
import { numberText, parseNumber, stepValue, unitOf } from "./paramModel"

interface Props {
  spot: CurveSpot
  /** Gewählte Punkte, aufsteigend, mindestens einer */
  points: readonly AutomationPoint[]
  map: SignaturePoint[]
  /** Ende der Zeitachse. Dahinter sähe man den Punkt nicht. */
  end: () => number
  /** Die Felder verschwinden mit der Auswahl. Lag der Fokus darin, soll er im Reiter bleiben, sonst träfen die Tasten die Blöcke im Song. */
  onLeave: () => void
}

/** Stelle, Wert und Halten der gewählten Punkte. Je Auswahl neu (`key`): Ein angefangener Text gehört nie zum nächsten Punkt. Bei mehreren rückt die Stelle alle gemeinsam, der Wert gilt für alle. */
export function PointFields({ spot, points, map, end, onLeave }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const { param } = spot
  const [first] = points
  const last = points[points.length - 1]
  const mixed = t("mixed")
  const same = points.every((p) => p.value === first.value)
  const holds = points.every((p) => p.hold)
  const place = placeText(map, first.tick)
  const { num, den } = barAt(map, first.tick).signature
  const beat = (PPQ * 4) / den
  const unit = unitOf(param)
  const box = useRef<HTMLDivElement>(null)
  const leave = useRef(onLeave)
  useLayoutEffect(() => { leave.current = onLeave })
  useLayoutEffect(() => {
    const el = box.current!
    return () => { if (el.contains(document.activeElement)) leave.current() }
  }, [])
  const move = (ticks: number) => movePointsBy(spot, points, { ticks: fitShift(points, Math.min(ticks, Math.max(0, end() - last.tick))), from: 0, to: 0 })
  /** Ein Schritt weiter, am Rand nur so weit wie möglich */
  const step = (by: number) => nudgeTime(spot, (tick) => {
    const to = Math.max(0, Math.min(tick + by, Math.max(tick, end() - (last.tick - first.tick))))
    return to === tick ? null : to
  })
  const reach = (text: string) => {
    const tick = parsePlace(map, text)
    return tick !== null && tick + last.tick - first.tick <= end() ? tick : null
  }
  return (
    <div ref={box} className="flex flex-col gap-1.5">
      <Field
        label={t("automation_place")} value={place} mixed={points.length > 1 ? t("mixed_from", { place }) : undefined} hint={t("automation_place_hint")}
        valid={(text) => reach(text) !== null} onCommit={(text) => move(reach(text)! - first.tick)} onStep={(d, big) => step(d * (big ? beat * num : beat))}
      />
      <Field
        label={unit ? t("automation_value_unit", { unit }) : t("automation_value")} value={same ? numberText(param, first.value, i18n.language) : ""} mixed={same ? undefined : mixed}
        hint={param === "pan" ? t("automation_pan_hint") : t("automation_value_hint")} valid={(text) => parseNumber(param, text) !== null} onCommit={(text) => setValues(spot, points, parseNumber(param, text)!)}
        onStep={(d, big) => movePointsBy(spot, points, { ticks: 0, from: first.value, to: stepValue(param, first.value, d * (big ? 10 : 1)) }, true)}
      />
      <div className="flex gap-1.5 pl-[104px]">
        <CockpitButton data-hold className="px-2 py-0.5" tone={holds ? "primary" : "default"} aria-pressed={holds} title={`${t("automation_hold_hint")} (H)`} onClick={() => holdPoints(spot, points.map((p) => p.tick))}>{t("automation_hold")}</CockpitButton>
        <CockpitButton className="px-2 py-0.5" title={t("strip_key_delete")} onClick={() => deleteChosen(spot)}>{t("strip_delete")}</CockpitButton>
      </div>
    </div>
  )
}
