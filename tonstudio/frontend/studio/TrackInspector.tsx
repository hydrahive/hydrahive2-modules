import { useState } from "react"
import { useTranslation } from "react-i18next"
import { DELAY_MAX, setDelay, setTranspose, setVelocityOffset, TRANSPOSE_MAX, VELOCITY_MAX } from "../edit/inspect"
import type { MidiTrack, Track } from "../types"
import { editSong, refuseFrozen } from "./blockActions"
import { TRACK_COLORS, trackColor } from "./facts"
import { Field } from "./Field"
import { Slider } from "./Slider"
import { SoundDialog } from "./SoundDialog"
import { useSoundLabel } from "./soundLabel"
import { colorTrack, nameTrack } from "./trackActions"

const row = "flex items-center gap-2 text-xs text-[#9aa7bc]"
const name = "w-24 shrink-0"
/** Regler unter seinem Feld */
const under = "ml-[104px] w-0 min-w-0 flex-1"

/** „-3“, „+3“, „−2,5“ */
export const parseSigned = (text: string): number =>
  /^[+\-−]?\d{1,5}([.,]\d{1,3})?$/.test(text.trim()) ? Number(text.trim().replace("−", "-").replace(",", ".")) : NaN
const isNumber = (text: string) => !Number.isNaN(parseSigned(text))
const isWhole = (text: string) => Number.isInteger(parseSigned(text))

/** Werte der gewählten Spur: Name, Farbe, Klang und was mit allen ihren Noten geschieht */
export function TrackInspector({ track, index }: { track: Track; index: number }) {
  const { t } = useTranslation("tonstudio")
  return (
    <>
      <Field label={t("name")} value={track.name} maxLength={120} onCommit={(next) => nameTrack(track.id, next)} />
      <div className={row}>
        <span aria-hidden className={`${name} self-start pt-0.5`}>{t("track_color")}</span>
        <div role="group" aria-label={t("track_color")} className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          <Swatch id={track.id} color={null} shown={trackColor({ ...track, color: null }, index)} label={t("color_auto")} on={track.color === null} />
          {TRACK_COLORS.map((color, i) => (
            <Swatch key={color} id={track.id} color={color} shown={color} label={t("color_number", { number: i + 1 })} on={track.color?.toLowerCase() === color} />
          ))}
        </div>
      </div>
      {track.kind === "midi" ? <MidiFields track={track} /> : <p className="text-xs text-[#9aa7bc]">{t("sound_audio")}</p>}
    </>
  )
}

function Swatch({ id, color, shown, label, on }: { id: string; color: string | null; shown: string; label: string; on: boolean }) {
  return (
    <button
      type="button" aria-pressed={on} aria-label={label} title={label} onClick={() => colorTrack(id, color)} style={color ? { backgroundColor: shown } : { borderColor: shown, color: shown }}
      className={`grid h-5 w-5 place-items-center rounded-full border text-[10px] font-black outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff] ${on ? "ring-2 ring-white" : ""} ${color ? "border-white/25" : ""}`}
    >{color ? "" : "A"}</button>
  )
}

function MidiFields({ track }: { track: MidiTrack }) {
  const { t, i18n } = useTranslation("tonstudio")
  const [choosing, setChoosing] = useState(false)
  const { id, transpose, velocity_offset: velocity, delay_ms: delay } = track
  const sound = useSoundLabel(track)
  const signed = (n: number) => n.toLocaleString(i18n.language, { signDisplay: "exceptZero", maximumFractionDigits: 1, useGrouping: false })
  const value = Math.abs(delay).toLocaleString(i18n.language)
  const delayText = delay === 0 ? t("delay_none") : delay > 0 ? t("delay_later", { value }) : t("delay_earlier", { value })
  const toTranspose = (n: number, merge?: string) => editSong("transpose", (s) => setTranspose(s, id, n), merge)
  const toVelocity = (n: number, merge?: string) => editSong("velocity", (s) => setVelocityOffset(s, id, n), merge)
  const toDelay = (n: number, merge?: string) => editSong("delay", (s) => setDelay(s, id, n), merge)
  return (
    <>
      <div className={row}>
        <span aria-hidden className={name}>{t("step_sound")}</span>
        <button
          type="button" aria-haspopup="dialog" aria-label={t("inspector_sound", { sound: sound.text })} title={sound.missing ? t("sound_missing_long") : sound.text} onClick={() => (track.frozen ? refuseFrozen(id) : setChoosing(true))}
          className={`h-7 min-w-0 flex-1 truncate rounded-[4px] border px-2 text-left text-xs ${sound.missing
            ? "border-rose-400/50 bg-rose-500/10 text-rose-200"
            : "border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] text-[#e8eef8] hover:border-[#69d7ff]/40"}`}
        >{sound.missing && "⚠ "}{sound.text}</button>
      </div>
      <Field
        label={t("transpose")} value={signed(transpose)} hint={track.instrument.drums ? t("transpose_drums_hint") : t("transpose_hint", { max: TRANSPOSE_MAX })} valid={isWhole}
        onCommit={(text) => toTranspose(parseSigned(text))} onStep={(d, big) => toTranspose(transpose + d * (big ? 12 : 1), `transpose ${id}`)}
      />
      <Field
        label={t("velocity")} value={signed(velocity)} hint={t("velocity_hint")} valid={isWhole}
        onCommit={(text) => toVelocity(parseSigned(text))} onStep={(d, big) => toVelocity(velocity + d * (big ? 10 : 1), `velocity ${id}`)}
      />
      <Slider
        label={t("velocity_slider")} value={velocity} min={-VELOCITY_MAX} max={VELOCITY_MAX} step={1} reset={0} spoken={signed(velocity)} hint={t("zero_hint")}
        className={under} onChange={(v) => toVelocity(v, `velocity ${id}`)}
      />
      <Field
        label={t("delay")} value={signed(delay)} hint={t("delay_hint")} valid={isNumber}
        onCommit={(text) => toDelay(parseSigned(text))} onStep={(d, big) => toDelay(delay + d * (big ? 10 : 1), `delay ${id}`)}
      />
      <Slider
        label={t("delay_slider")} value={delay} min={-DELAY_MAX} max={DELAY_MAX} step={5} reset={0} spoken={delayText} hint={t("zero_hint")}
        className={under} onChange={(v) => toDelay(v, `delay ${id}`)}
      />
      {choosing && <SoundDialog track={track} onClose={() => setChoosing(false)} />}
    </>
  )
}
