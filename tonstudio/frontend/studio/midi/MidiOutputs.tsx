import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import type { MidiTrack } from "../../types"
import { Group, Row } from "../piano/ToolWindow"
import type { MidiDevice } from "./access"
import { ChannelPick, DevicePick } from "./DevicePick"
import { chooseSink, hasClock, NOWHERE, setClock, useSinks } from "./sinks"

const Check = ({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) => (
  <label className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span className="min-w-0 break-words">{children}</span></label>
)

/** Ausgang der Spur und welche Geräte den Takt bekommen */
export function MidiOutputs({ track, outputs }: { track: MidiTrack; outputs: readonly MidiDevice[] }) {
  const { t } = useTranslation("tonstudio")
  const sink = useSinks((s) => s.sinks[track.id]) ?? NOWHERE
  const clocks = useSinks((s) => s.clocks)
  return (
    <>
      <Group title={t("midi_out")}>
        <Row label={t("midi_device")}><DevicePick label={t("midi_out")} none={t("midi_out_none")} value={sink.device} devices={outputs} onChange={(device) => chooseSink(track.id, { device })} /></Row>
        {sink.device && (
          <>
            <Row label={t("midi_channel")}><ChannelPick value={sink.channel} onChange={(channel) => chooseSink(track.id, { channel })} /></Row>
            <Check on={sink.silent} onChange={(silent) => chooseSink(track.id, { silent })}>{t("midi_out_silent")}</Check>
            <Check on={sink.program} onChange={(program) => chooseSink(track.id, { program })}>{t("midi_out_program")}</Check>
            <p>{t("midi_out_hint")}</p>
          </>
        )}
      </Group>
      {outputs.length > 0 && (
        <Group title={t("midi_clock")}>
          {outputs.map((d) => <Check key={d.id} on={hasClock(d, clocks)} onChange={(on) => setClock(d, on)}>{d.name || t("midi_unnamed")}</Check>)}
          <p>{t("midi_clock_hint")}</p>
        </Group>
      )}
    </>
  )
}
