import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { SLOTS } from "../../edit/limits"
import type { MidiTrack, SlotName } from "../../types"
import { switchTo, useLive } from "../live"

/** Schaltet die Spur beim Abspielen auf einen Platz um. Hell ist, was klingt, gestrichelt, was am Taktende kommt. */
export function LiveSwitch({ track }: { track: MidiTrack }) {
  const { t } = useTranslation("tonstudio")
  const live = useLive((s) => s.tracks[track.id])
  const filled = SLOTS.filter((slot) => track.slots?.[slot] !== undefined)
  if (filled.length === 0) return null
  const now = live?.now ?? null
  const button = (slot: SlotName | null) => {
    const waits = live !== undefined && live.next === slot
    const label = slot ? t("live_to", { slot }) : t("live_to_song")
    const name = waits ? `${label} (${t("live_waits")})` : label
    return (
      <CockpitButton
        key={slot ?? "song"} data-live={slot ?? "song"} data-waits={waits || undefined} className={`min-w-8 px-2 py-1 ${waits ? "!border-dashed !border-[#fbbf24] !bg-[#fbbf24]/15 !text-[#fbbf24]" : ""}`}
        tone={now === slot ? "primary" : "default"} aria-pressed={now === slot} aria-label={name} title={name} disabled={track.frozen} onClick={() => switchTo(track.id, slot)}
      >{slot ?? t("live_song")}</CockpitButton>
    )
  }
  return (
    <div role="group" aria-label={t("live")} className="flex flex-col gap-1.5">
      <p><b className="text-[#e8eef8]">{t("live")}</b> {track.frozen ? t("live_frozen") : t("live_hint")}</p>
      <div className="flex flex-wrap gap-1">{button(null)}{filled.map(button)}</div>
    </div>
  )
}
