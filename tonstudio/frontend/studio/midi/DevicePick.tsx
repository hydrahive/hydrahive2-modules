import { useTranslation } from "react-i18next"
import { PICK } from "../piano/ToolWindow"
import type { MidiDevice } from "./access"
import { chosenDevice } from "./sources"

interface Props {
  label: string
  /** Eintrag ohne bestimmtes Gerät */
  none: string
  value: Pick<MidiDevice, "id" | "name"> | null
  devices: readonly MidiDevice[]
  onChange: (device: Pick<MidiDevice, "id" | "name"> | null) => void
}

/** Auswahl eines Geräts. Ein abgestecktes bleibt stehen und sagt es, damit die Wahl beim Anstecken wieder gilt. */
export function DevicePick({ label, none, value, devices, onChange }: Props) {
  const { t } = useTranslation("tonstudio")
  const here = chosenDevice({ device: value }, devices)
  const nameOf = (d: Pick<MidiDevice, "name">) => d.name || t("midi_unnamed")
  return (
    <>
      <select
        aria-label={label} value={here?.id ?? value?.id ?? ""} className={`${PICK} flex-1`}
        onChange={(e) => { const next = devices.find((d) => d.id === e.target.value); if (next || e.target.value === "") onChange(next ?? null) }}
      >
        <option value="">{none}</option>
        {devices.map((d) => <option key={d.id} value={d.id}>{d.busy ? t("midi_name_busy", { name: nameOf(d) }) : nameOf(d)}</option>)}
        {value && !here && <option value={value.id}>{t("midi_name_gone", { name: nameOf(value) })}</option>}
      </select>
      {here?.busy && <p className="basis-full text-[#fbbf24]">{t("midi_busy")}</p>}
    </>
  )
}

/** `all`: Auch „alle Kanäle“ (0) steht zur Wahl. */
export function ChannelPick({ value, all, onChange }: { value: number; all?: boolean; onChange: (channel: number) => void }) {
  const { t } = useTranslation("tonstudio")
  return (
    <select aria-label={t("midi_channel")} value={value} className={PICK} onChange={(e) => onChange(Number(e.target.value))}>
      {all && <option value={0}>{t("midi_channel_all")}</option>}
      {Array.from({ length: 16 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
    </select>
  )
}
