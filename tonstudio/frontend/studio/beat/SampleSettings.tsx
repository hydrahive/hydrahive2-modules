import { useTranslation } from "react-i18next"
import { CHOKE_MAX, PAD_GAIN_MAX, PAD_GAIN_MIN, TUNE_MAX } from "../../edit/pads"
import type { MidiTrack, Pad } from "../../types"
import { Field } from "../Field"
import { PICK, Row } from "../piano/ToolWindow"
import { Slider } from "../Slider"
import { parseSigned } from "../TrackInspector"
import { rowName } from "./drumNames"
import { setChoke, setPadGain, setPadPan, setTune } from "./sampleActions"
import { sameGroup } from "./sampleModel"

const isNumber = (text: string) => !Number.isNaN(parseSigned(text))
const wide = "min-w-0 flex-1"

/** Tonhöhe, Lautstärke, Panorama und Gruppe eines Samples */
export function SampleSettings({ track, pitch, pad }: { track: MidiTrack; pitch: number; pad: Pad }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { id, pads, instrument: { drums } } = track
  const { tune, gain_db: gain, pan, choke } = pad
  const signed = (n: number, digits: number) => n.toLocaleString(i18n.language, { signDisplay: "exceptZero", maximumFractionDigits: digits, useGrouping: false })
  const side = Math.round(Math.abs(pan) * 100)
  const where = side === 0 ? t("pan_center") : pan < 0 ? t("pan_left", { value: side }) : t("pan_right", { value: side })
  const others = sameGroup(pads, pitch).map((p) => rowName(p, drums, i18n.language))
  return (
    <div role="group" aria-label={t("sample_settings")} className="flex flex-col gap-1">
      <Field
        label={t("sample_tune")} hint={t("sample_tune_hint")} value={signed(tune, 2)} valid={isNumber}
        onCommit={(text) => setTune(id, pitch, parseSigned(text), false)} onStep={(d, big) => setTune(id, pitch, tune + d * (big ? 12 : 1))}
      />
      <Row label="">
        <Slider
          label={t("sample_tune_slider")} value={tune} min={-TUNE_MAX} max={TUNE_MAX} step={1} reset={0} spoken={t("sample_semitones", { value: signed(tune, 2) })}
          hint={t("zero_hint")} className="w-[230px]" onChange={(v) => setTune(id, pitch, v)}
        />
      </Row>
      <Row label={t("sample_gain")}>
        <Slider
          label={t("sample_gain")} value={gain} min={PAD_GAIN_MIN} max={PAD_GAIN_MAX} step={0.5} reset={0} spoken={`${signed(gain, 1)} dB`} shown={`${signed(gain, 1)} dB`}
          hint={t("gain_hint")} className="w-[180px]" onChange={(v) => setPadGain(id, pitch, v)}
        />
      </Row>
      <Row label={t("step_pan")}>
        <Slider
          label={t("step_pan")} value={pan} min={-1} max={1} step={0.05} reset={0} spoken={where} shown={side === 0 ? t("pan_center") : `${pan < 0 ? "L" : "R"} ${side}`}
          hint={t("pan_hint")} className="w-[180px]" onChange={(v) => setPadPan(id, pitch, v)}
        />
      </Row>
      <Row label={t("sample_choke")}>
        <select aria-label={t("sample_choke")} title={t("sample_choke_hint")} value={choke} onChange={(e) => setChoke(id, pitch, Number(e.target.value))} className={PICK}>
          {Array.from({ length: CHOKE_MAX + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? t("sample_choke_none") : n}</option>)}
        </select>
        {choke > 0 && <span className={`${wide} truncate`} title={t("sample_choke_hint")}>{others.length > 0 ? t("sample_choke_with", { names: others.join(", ") }) : t("sample_choke_alone")}</span>}
      </Row>
    </div>
  )
}
