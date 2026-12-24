import { useTranslation } from "react-i18next"
import { SLOTS } from "../../edit/limits"
import type { Song } from "../../types"
import { trackColor } from "../facts"
import { startPad, stopPad } from "../launchpad"
import { recordPad, usePadRecorder } from "../launchRecord"
import { useLive } from "../live"
import { openBeat, openPiano } from "../lowerStore"
import { openSlot } from "../slots/slotActions"
import { useStudio } from "../store"
import { chooseTrack } from "../trackChoice"
import { GAIN_MIN, setGain, setPan, toggleMute, toggleSolo } from "../trackEdits"
import { GREEN, litLevels, litPan, LEVELS, PADS, padState, PANS, RED, SIDE, spotOf, type Lane } from "./deviceModel"
import { useDevice, type MixFunction } from "./deviceStore"
import { PadGrid, type PadLook } from "./PadGrid"

const nothing = () => undefined
const FULL: readonly (MixFunction | null)[] = ["volume", "pan"]
/** Farben der untersten Zeile wie beim Launchpad X */
const ROW_COLORS: Partial<Record<MixFunction, string>> = { stop: RED, mute: "#ffd23f", solo: "#4d8dff", arm: RED }

/** Clips A bis H der acht gezeigten Spuren. Im Mixer kommen Regler oder Schalter darüber (`mix`). */
export function SessionPads({ song, lanes, mix }: { song: Song; lanes: readonly Lane[]; mix: MixFunction | null }) {
  const { t, i18n } = useTranslation("tonstudio")
  const live = useLive((s) => s.tracks)
  const change = useStudio((s) => s.change)
  const arm = useDevice((s) => s.arm)
  const taping = usePadRecorder()
  const nameOf = ({ track }: Lane) => track.name || t("track_unnamed")
  const bottom = mix && !FULL.includes(mix) ? mix : null

  function clip(row: number, lane: Lane | undefined): PadLook {
    if (!lane) return { color: null, name: t("launch_no_track"), off: true }
    const { track, index } = lane
    const slot = SLOTS[row]
    const state = padState(track, slot, live[track.id])
    const place = { slot, track: nameOf(lane) }
    if (state === "empty" && taping.trackId === track.id && taping.slot === slot) {
      const name = taping.state === "recording" ? t("launch_records", place) : taping.state === "waiting" ? t("launch_record_waits", place) : t("launch_record_ends", place)
      return { color: RED, records: true, glow: taping.state === "recording" ? "plays" : "waits", name, text: nameOf(lane) }
    }
    if (state === "empty" && arm === track.id) return { color: RED, dim: true, name: t("launch_record_here", place) }
    if (state === "empty") return { color: null, name: t("launch_empty", place) }
    const text = song.patterns[track.slots![slot]!]?.name || nameOf(lane)
    const name = state === "plays" ? t("launch_plays", place) : state === "waits" ? t("launch_waits", place) : state === "frozen" ? t("launch_frozen", place) : t("launch_start", place)
    return { color: trackColor(track, index), name, text, dim: state === "frozen", glow: state === "plays" || state === "waits" ? state : undefined }
  }
  function control(pad: number): PadLook {
    const { row, column } = spotOf(pad)
    const lane = lanes[mix === "pan" ? row : column]
    if (!lane) return { color: null, name: t("launch_no_track"), off: true }
    const { track, index } = lane
    if (mix === "pan") {
      const value = Math.round(Math.abs(PANS[column]) * 100)
      const side = value === 0 ? t("pan_center") : PANS[column] < 0 ? t("pan_left", { value }) : t("pan_right", { value })
      const near = Math.min(...PANS.map((pan) => Math.abs(pan - track.pan)))
      return { pressed: Math.abs(PANS[column] - track.pan) === near, color: litPan(track.pan, column) ? trackColor(track, index) : null, name: `${t("pan", { name: nameOf(lane) })}: ${side}`, text: column === 0 ? nameOf(lane) : undefined }
    }
    const step = SIDE - 1 - row
    const db = LEVELS[step] === GAIN_MIN ? t("gain_off") : `${LEVELS[step].toLocaleString(i18n.language, { signDisplay: "exceptZero" })} dB`
    const lit = litLevels(track.gain_db)
    return { pressed: step === 0 ? lit === 0 : step === lit - 1, color: step < lit ? GREEN : null, name: `${t("gain", { name: nameOf(lane) })}: ${db}`, text: db }
  }
  function lastRow(column: number, what: MixFunction): PadLook {
    const lane = lanes[column]
    if (!lane) return { color: null, name: t("launch_no_track"), off: true }
    const { track } = lane
    const now = live[track.id]?.now
    const on = what === "stop" ? now !== undefined && now !== null && now !== "stop" : what === "mute" ? track.mute : what === "solo" ? track.solo : arm === track.id
    return { pressed: on, color: ROW_COLORS[what]!, dim: !on, name: `${t(`launch_mix_${what}`)}: ${nameOf(lane)}`, text: t(`launch_mix_${what}`) }
  }
  const looks = PADS.map((pad) => {
    const { row, column } = spotOf(pad)
    if (mix && FULL.includes(mix)) return control(pad)
    return bottom && row === SIDE - 1 ? lastRow(column, bottom) : clip(row, lanes[column])
  })

  function hit(pad: number) {
    const { row, column } = spotOf(pad)
    const lane = lanes[mix === "pan" ? row : column]
    if (!lane) return
    const { track: { id, slots } } = lane
    if (mix === "volume") return change("gain", (s) => setGain(s, id, LEVELS[SIDE - 1 - row]), `gain ${id}`)
    if (mix === "pan") return change("pan", (s) => setPan(s, id, PANS[column]), `pan ${id}`)
    if (bottom && row === SIDE - 1) {
      if (bottom === "stop") return stopPad(id)
      if (bottom === "arm") {
        chooseTrack(id)
        return useDevice.setState({ arm: arm === id ? null : id })
      }
      return bottom === "mute" ? change("mute", (s) => toggleMute(s, id)) : change("solo", (s) => toggleSolo(s, id))
    }
    // Wie beim Launchpad: Ein leeres Pad nimmt auf, wenn die Spur scharf ist, sonst stoppt es, was auf ihr läuft.
    if (slots?.[SLOTS[row]] === undefined && (arm === id || (taping.trackId === id && taping.slot === SLOTS[row]))) {
      const before = taping.state
      recordPad(id, SLOTS[row])
      // Zum Einspielen braucht es Töne: Die Pads zeigen sie gleich.
      if (before === "off" && usePadRecorder.getState().trackId === id) { chooseTrack(id); useDevice.setState({ view: "note" }) }
    } else if (slots?.[SLOTS[row]] === undefined) stopPad(id)
    else startPad(id, SLOTS[row])
  }
  function edit(pad: number) {
    const { row, column } = spotOf(pad)
    const lane = lanes[column]
    if (!lane || (mix && FULL.includes(mix)) || (bottom && row === SIDE - 1)) return
    openSlot(lane.track, SLOTS[row])
    if (lane.track.instrument.drums) openBeat()
    else openPiano()
  }
  return <PadGrid label={t("launch_pads")} looks={looks} hit={hit} lift={nothing} onEdit={edit} />
}
