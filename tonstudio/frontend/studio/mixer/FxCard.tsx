import { memo } from "react"
import { useTranslation } from "react-i18next"
import { BANDS, effectOf, FILTER_TYPES, RANGES, type AllEffects, type EffectName } from "../../edit/effectModel"
import { applyPreset, channelOf, resetEffect, setEffect, switchEffect, type Channel, type EffectPatch } from "../../edit/effects"
import type { AutomationParam } from "../../edit/automationModel"
import { FollowBadge } from "../automation/FollowBadge"
import { PICK } from "../piano/ToolWindow"
import { useStudio } from "../store"
import type { FieldName, FieldRange } from "./fxFields"
import { FxCurve } from "./FxCurve"
import { effectPreset } from "./fxPresets"
import { DialRow, FxSwitch, Line, PresetPick, ResetButton } from "./fxParts"

type Part = keyof typeof RANGES
const fieldsOf = (part: Part) => Object.entries(RANGES[part]) as [FieldName, FieldRange][]

/** Ein Effekt: Schalter, Voreinstellung, Zurücksetzen und Regler. Zeichnet nur neu, wenn er sich selbst ändert. */
export const FxCard = memo(function FxCard({ channel, name }: { channel: Channel; name: EffectName }) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const own = useStudio((s) => (s.song ? channelOf(s.song, channel)?.effects?.[name] : undefined))
  const value: AllEffects[EffectName] = own ?? effectOf(undefined, name)
  const title = t(`fx_${name}`)

  /** Wer an einem ausgeschalteten Effekt dreht, will ihn hören: Er geht dabei an. */
  function turn(patch: object, field?: string) {
    change("fx_value", (s) => setEffect(s, channel, name, { ...patch, on: true } as EffectPatch<typeof name>), field && `fx ${channel.kind} ${channel.id} ${name} ${field}`)
  }
  /** Regler eines Effekts oder eines Bands des EQ */
  const dials = (part: Part, values: Record<string, unknown>, spoken: string, wrap: (patch: object) => object) => fieldsOf(part).map(([field, range]) => {
    const label = part === "compressor" && field === "gain_db" ? t("fx_field_makeup") : t(`fx_field_${field}`)
    const now = values[field] as number
    return (
      <DialRow
        key={field} label={label} name={`${spoken}: ${label}`} field={field} range={range} value={now}
        badge={<FollowBadge owner={channel} param={`effects.${name}${name === "eq" ? `.${part}` : ""}.${field}` as AutomationParam} name={`${spoken}: ${label}`} />}
        onChange={(next) => { if (next !== now) turn(wrap({ [field]: next }), `${part} ${field}`) }}
      />
    )
  })
  return (
    <section data-effect={name} aria-label={title} className={`rounded-[4px] border bg-[rgb(var(--hh-s-innen,17_24_39))] p-2 ${value.on ? "border-[#69d7ff]/60" : "border-[rgb(var(--hh-s-rand,42_54_75))]"} ${name === "eq" || name === "filter" ? "min-[600px]:col-span-2" : ""}`}>
      <div className="mb-1.5 flex items-center gap-1.5">
        <FxSwitch name={title} on={value.on} onSwitch={(on) => change("fx_switch", (s) => switchEffect(s, channel, name, on))} />
        <PresetPick of={name} name={title} value={effectPreset(name, value as never)} className="w-32" onPick={(id) => change("fx_preset", (s) => applyPreset(s, channel, name, id as never))} />
        <ResetButton name={title} disabled={!own} onClick={() => change("fx_reset", (s) => resetEffect(s, channel, name))} />
      </div>
      <div className={value.on ? "" : "opacity-60"}>
        {name === "eq" && <div className="mb-1.5"><FxCurve name="eq" value={value as AllEffects["eq"]} /></div>}
        {name === "filter" ? (
          <div className="grid items-center gap-x-4 gap-y-1.5 min-[600px]:grid-cols-2">
            <div>
              <Line label={t("fx_filter_type")}>
                <select aria-label={`${title}: ${t("fx_filter_type")}`} value={(value as AllEffects["filter"]).type} onChange={(e) => turn({ type: e.target.value })} className={`${PICK} col-span-2`}>
                  {FILTER_TYPES.map((type) => <option key={type} value={type}>{t(`fx_filter_${type}`)}</option>)}
                </select>
              </Line>
              {dials(name, { ...value }, title, (patch) => patch)}
            </div>
            <FxCurve name="filter" value={value as AllEffects["filter"]} />
          </div>
        ) : name === "eq" ? (
          <div className="grid gap-x-4 gap-y-1.5 min-[600px]:grid-cols-2">
            {BANDS.map((band) => (
              <div key={band} role="group" aria-label={t(`fx_band_${band}`)}>
                <p aria-hidden className="font-bold text-[#e8eef8]">{t(`fx_band_${band}`)}</p>
                {dials(band, { ...(value as AllEffects["eq"])[band] }, `${title}, ${t(`fx_band_${band}`)}`, (patch) => ({ [band]: patch }))}
              </div>
            ))}
          </div>
        ) : dials(name, { ...value }, title, (patch) => patch)}
      </div>
    </section>
  )
})
