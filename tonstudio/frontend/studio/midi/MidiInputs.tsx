import { X } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { MidiTrack } from "../../types"
import { Group, PICK, Row } from "../piano/ToolWindow"
import type { MidiDevice } from "./access"
import { ChannelPick, DevicePick } from "./DevicePick"
import { forgetKnob, learn, useLearn, type KnobTarget } from "./learn"
import { chooseSource, EVERYTHING, useSources } from "./sources"

/** Regler der Aufnahme, die sich lernen lassen (CC) */
const CONTROLLERS = [1, 11, 64, 71, 74, 91, 93]
const idOf = (target: KnobTarget) => (target.kind === "cc" ? `cc${target.controller}` : target.kind)
const targetFrom = (id: string): KnobTarget => (id === "gain" || id === "pan" ? { kind: id } : { kind: "cc", controller: Number(id.slice(2)) })

/** Eingang der Spur und gelernte Regler */
export function MidiInputs({ track, devices }: { track: MidiTrack; devices: readonly MidiDevice[] }) {
  const { t } = useTranslation("tonstudio")
  const source = useSources((s) => s.sources[track.id]) ?? EVERYTHING
  const { knobs, learning } = useLearn()
  const [goal, setGoal] = useState("gain")
  useEffect(() => () => learn(null), [])          // sonst lernte der nächste Regler auch bei geschlossenem Fenster
  const nameOf = (id: string) => (id === "gain" ? t("midi_knob_gain") : id === "pan" ? t("midi_knob_pan") : CONTROLLERS.includes(Number(id.slice(2))) ? t(`lane_name_${id}`) : t("lane_name_other", { number: id.slice(2) }))
  return (
    <>
      <Group title={t("midi_in")}>
        <Row label={t("midi_device")}><DevicePick label={t("midi_in")} none={t("midi_in_all")} value={source.device} devices={devices} onChange={(device) => chooseSource(track.id, { device })} /></Row>
        <Row label={t("midi_channel")}><ChannelPick all value={source.channel} onChange={(channel) => chooseSource(track.id, { channel })} /></Row>
      </Group>
      <Group title={t("midi_learn")}>
        <div className="flex w-full items-center gap-2">
          <select
            aria-label={t("midi_learn_goal")} value={goal} className={`${PICK} flex-1`}
            onChange={(e) => { setGoal(e.target.value); if (learning) learn(targetFrom(e.target.value)) }}
          >
            {["gain", "pan", ...CONTROLLERS.map((c) => `cc${c}`)].map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
          </select>
          <CockpitButton className="px-2 py-1" aria-pressed={learning !== null} tone={learning ? "primary" : "default"} disabled={devices.length === 0} onClick={() => learn(learning ? null : targetFrom(goal))}>{t("midi_learn_start")}</CockpitButton>
        </div>
        <p role="status">{learning ? t("midi_learn_now", { name: nameOf(idOf(learning)) }) : t("midi_learn_hint")}</p>
        {knobs.length > 0 && (
          <ul className="flex w-full flex-col gap-1">
            {knobs.map((k) => {
              const text = t("midi_knob", { device: k.device, number: k.controller, channel: k.channel, name: nameOf(idOf(k.target)) })
              return (
                <li key={`${k.device} ${k.channel} ${k.controller}`} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 break-words">{text}</span>
                  <button type="button" aria-label={t("midi_knob_forget", { name: text })} title={t("midi_knob_forget", { name: text })} onClick={() => forgetKnob(k)} className="rounded-[4px] p-0.5 outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-[#69d7ff]"><X size={12} aria-hidden /></button>
                </li>
              )
            })}
          </ul>
        )}
      </Group>
    </>
  )
}
