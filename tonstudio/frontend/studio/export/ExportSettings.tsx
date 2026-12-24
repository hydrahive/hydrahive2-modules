import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { LoudnessTarget } from "../mixer/LoudnessTarget"
import { levelText } from "../mixer/loudnessModel"
import { CHOICES, formatsOf, type Choice } from "./exportModel"
import type { ExportOptions } from "./job"

export type Settings = Choice & Pick<ExportOptions, "name" | "range">
const box = "w-full rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1.5 text-sm text-[#e8eef8] outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]"

interface PickProps<T extends string | number> {
  name: string
  label: string
  value: T
  options: readonly { value: T; text: string; disabled?: boolean }[]
  onPick: (value: T) => void
  children?: ReactNode
}

/** Eine Wahl aus wenigen. Echte Optionsfelder: Pfeiltasten und Vorleser kennen sie. */
function Pick<T extends string | number>({ name, label, value, options, onPick, children }: PickProps<T>) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs font-black text-[#e8eef8]">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label key={o.value} className={`relative ${o.disabled ? "opacity-40" : "cursor-pointer"}`}>
            <input type="radio" name={name} value={o.value} checked={o.value === value} disabled={o.disabled} onChange={() => onPick(o.value)} className="peer absolute inset-0 opacity-0" />
            <span className="block rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-2.5 py-1.5 text-xs font-bold text-[#9aa7bc] peer-checked:border-[#69d7ff] peer-checked:bg-[#163248] peer-checked:text-[#c8f2ff] peer-focus-visible:ring-2 peer-focus-visible:ring-[#69d7ff]">{o.text}</span>
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  )
}

/** `target`: Zielwert der Lautheit in LUFS, `loop`: Es steht einer. */
export function ExportSettings({ value, target, loop, onChange }: { value: Settings; target: number; loop: boolean; onChange: (patch: Partial<Settings>) => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  return (
    <div data-export-settings className="grid gap-x-6 gap-y-3 min-[560px]:grid-cols-2">
      <label className="flex flex-col gap-1 text-xs font-black text-[#e8eef8] min-[560px]:col-span-2">{t("export_name")}
        <input value={value.name} maxLength={200} className={`${box} font-normal`} onChange={(e) => onChange({ name: e.target.value })} />
      </label>
      <div className="min-[560px]:col-span-2">
        <Pick name="export-kind" label={t("export_kind")} value={value.kind} onPick={(kind) => onChange({ kind })} options={CHOICES.kind.map((x) => ({ value: x, text: t(`export_kind_${x}`) }))}>
          <p className="mt-1 text-[11px]">{t(`export_kind_about_${value.kind}`)}</p>
        </Pick>
      </div>
      <Pick
        name="export-range" label={t("export_range")} value={value.range} onPick={(range) => onChange({ range })}
        options={[{ value: "song", text: t("export_range_song") }, { value: "loop", text: t("export_range_loop"), disabled: !loop }]}
      >{!loop && <p className="mt-1 text-[11px]">{t("export_range_no_loop")}</p>}</Pick>
      <Pick name="export-format" label={t("export_format")} value={value.format} onPick={(format) => onChange({ format })} options={formatsOf(value.kind).map((x) => ({ value: x, text: x.toUpperCase() }))}>
        <p className="mt-1 text-[11px]">{t(`export_about_${value.format}`)}</p>
      </Pick>
      {value.format === "mp3"
        ? <Pick name="export-bitrate" label={t("export_bitrate")} value={value.bitrate} onPick={(bitrate) => onChange({ bitrate })} options={CHOICES.bitrate.map((x) => ({ value: x, text: `${x} kbit/s` }))} />
        : <Pick name="export-bits" label={t("export_bits")} value={value.bits} onPick={(bits) => onChange({ bits })} options={CHOICES.bits.map((x) => ({ value: x, text: `${x} Bit` }))} />}
      <Pick name="export-rate" label={t("export_rate")} value={value.sample_rate} onPick={(sample_rate) => onChange({ sample_rate })} options={CHOICES.sample_rate.map((x) => ({ value: x, text: `${(x / 1000).toLocaleString(i18n.language)} kHz` }))} />
      <div className="min-[560px]:col-span-2">
        <Pick
          name="export-loudness" label={t("export_loudness")} value={value.loudness} onPick={(loudness) => onChange({ loudness })}
          options={[{ value: "mixer", text: t("export_loudness_mixer") }, { value: "target", text: t("export_loudness_target", { lufs: levelText(target, i18n.language) }) }]}
        >
          <p className="mt-1 text-[11px]">{t(`export_loudness_about_${value.loudness}`)}{value.kind === "package" && ` ${t("export_loudness_package")}`}</p>
          {value.loudness === "target" && <div className="mt-2 grid max-w-sm items-center gap-2 min-[560px]:grid-cols-2"><LoudnessTarget /></div>}
        </Pick>
      </div>
    </div>
  )
}
