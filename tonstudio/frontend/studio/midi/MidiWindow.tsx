import { Cable } from "lucide-react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { MidiTrack } from "../../types"
import { openWindow, useToolWindow } from "../piano/toolWindows"
import { ToolWindow } from "../piano/ToolWindow"
import { connect, disconnect, useMidi } from "./access"
import { MidiInputs } from "./MidiInputs"
import { MidiOutputs } from "./MidiOutputs"

/** Knopf und Fenster für MIDI-Geräte: Zugriff, Eingang, Regler und Ausgang der gewählten Spur */
export function MidiWindow({ track }: { track: MidiTrack | null }) {
  const { t } = useTranslation("tonstudio")
  const open = useToolWindow((s) => s.open === "midi")
  return (
    <ToolWindow
      label={t("midi_devices")} hint={t("midi_devices_hint")} icon={<Cable size={14} aria-hidden />} width={400} open={open} onOpen={(on) => openWindow(on ? "midi" : null)}
      title={<p className="min-w-0 truncate font-black text-[#e8eef8]">{t("midi_devices")}</p>}
    ><Access track={track} /></ToolWindow>
  )
}

function Access({ track }: { track: MidiTrack | null }) {
  const { t } = useTranslation("tonstudio")
  const { state, broken, devices, outputs } = useMidi()
  if (state !== "ready") {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="status" data-midi={broken ? "broken" : state}>{broken ? t("midi_state_broken") : t(`midi_state_${state}`)}</p>
        {(state === "off" || state === "denied" || broken) && <CockpitButton tone="primary" onClick={() => void connect()}>{state === "off" ? t("midi_connect") : t("midi_again")}</CockpitButton>}
        {state !== "off" && state !== "asking" && <p>{t("midi_rest_works")}</p>}
      </div>
    )
  }
  return (
    <>
      <p role="status" data-midi="ready" className="mb-2">{devices.length + outputs.length === 0 ? t("midi_none") : track ? t("midi_track", { name: track.name || t("track_unnamed") }) : t("record_no_track")}</p>
      {track && <MidiInputs track={track} devices={devices} />}
      {track && <MidiOutputs track={track} outputs={outputs} />}
      <CockpitButton onClick={disconnect}>{t("midi_disconnect")}</CockpitButton>
    </>
  )
}
