import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { SLOTS } from "../../edit/limits"
import type { Scale } from "../../edit/scales"
import type { MidiTrack, Song } from "../../types"
import { startCapture, stopCapture, useCapture } from "../launchCapture"
import { startScene, stopAllPads } from "../launchpad"
import { stopPadRecording, usePadRecorder } from "../launchRecord"
import { useLive } from "../live"
import { usePlayer } from "../player"
import { stopAny } from "../record/anyRecording"
import { startRecording } from "../record/recorder"
import { useRecorder } from "../record/recorderState"
import { clampFrom, GREEN, movePitch, RED, type Lane, type Move, type NoteLayout } from "./deviceModel"
import { MIX_FUNCTIONS, MIX_SENDS, useDevice, type View } from "./deviceStore"
import { pulseWith } from "./lightShow"
import { freeFocus } from "./usePadKeys"

/** Pulsieren und Blinken wie bei den Leuchten des Geräts. Wer Bewegung abgestellt hat, erkennt es am Zeichen auf dem Pad. */
const MOTION = `@keyframes hh-pad-plays{50%{filter:brightness(.62)}}@keyframes hh-pad-waits{50%{opacity:0}}
@media (prefers-reduced-motion:no-preference){.hh-pad-plays{animation:hh-pad-plays 1.1s ease-in-out infinite}.hh-pad-waits{animation:hh-pad-waits .42s steps(1) infinite}}`

interface EdgeProps {
  name: string
  children: ReactNode
  /** Leuchtet, `undefined`: kein Schalter */
  on?: boolean
  color?: string
  off?: boolean
  id: string
  onPress: () => void
}
/** Randknopf: dunkel, nur seine Beschriftung leuchtet */
function Edge({ name, children, on, color = GREEN, off, id, onPress }: EdgeProps) {
  return (
    <button
      type="button" data-edge={id} aria-label={name} title={name} aria-pressed={on} disabled={off} onMouseDown={(e) => { e.preventDefault(); freeFocus() }} onClick={onPress}
      style={on ? { color, textShadow: `0 0 8px ${color}` } : undefined}
      className="grid min-h-0 min-w-0 place-items-center overflow-hidden rounded-[12%] bg-black/45 p-[4%] text-center text-[clamp(8px,1.9cqmin,14px)] font-bold leading-tight text-[#f1f4f9] outline-none hover:bg-black/20 focus-visible:ring-2 focus-visible:ring-white active:brightness-150 disabled:text-[#7f8593]"
    >{children}</button>
  )
}

interface Props {
  song: Song
  lanes: readonly Lane[]
  armed: MidiTrack | null
  layout: NoteLayout
  scale: Scale
  /** Die 64 Pads */
  children: ReactNode
}
/** Das Gerät: oben Pfeile, Ansichten und Aufnahme, rechts die Zeilen oder im Mixer seine Funktionen */
export function Device({ song, lanes, armed, layout, scale, children }: Props) {
  const { t } = useTranslation("tonstudio")
  const { view, mix, from, first } = useDevice()
  const live = useLive((s) => s.tracks)
  const stopped = usePlayer((s) => s.state === "stopped")
  const recording = useRecorder((s) => s.state !== "off")
  const capturing = useCapture((s) => s.running)
  const taping = usePadRecorder((s) => s.state)
  const red = recording || capturing || taping !== "off"
  const show = (next: View) => useDevice.setState({ view: next })
  const note = view === "note"
  const shift = (by: number) => clampFrom(from + by, lanes.length)
  const arrow = (move: Move, sign: string) => {
    const side = move === "right" ? 1 : move === "left" ? -1 : 0
    const next = note ? movePitch(layout, first[layout], move, scale) : shift(side)
    const name = note ? t(`launch_note_${move}`) : side === 0 ? t("launch_rows_all") : side < 0 ? t("launch_tracks_left") : t("launch_tracks_right")
    return (
      <Edge id={move} name={name} off={next === (note ? first[layout] : from)} onPress={() => useDevice.setState(note ? { first: { ...first, [layout]: next } } : { from: next })}>{sign}</Edge>
    )
  }
  const playsRow = (slot: string) => Object.values(live).some(({ now }) => now === slot)
  return (
    <div className="grid aspect-square w-full grid-cols-9 grid-rows-[repeat(9,minmax(0,1fr))] gap-[0.9%] rounded-[2.2%] border border-black bg-[linear-gradient(160deg,#1b1c20,#0c0d0f)] p-[1.8%] shadow-2xl shadow-black/60 [container-type:size]" data-device={view}>
      <style>{MOTION}</style>
      {arrow("up", "▲")}{arrow("down", "▼")}{arrow("left", "◀")}{arrow("right", "▶")}
      <Edge id="session" name={view === "session" ? t("launch_to_mixer") : t("launch_to_session")} on={!note} color={view === "mixer" ? "#ff9d3c" : undefined} onPress={() => show(view === "session" ? "mixer" : "session")}>
        <span>Session<br /><span className={view === "mixer" ? "" : "text-[#c3c8d2]"}>Mixer</span></span>
      </Edge>
      <Edge id="note" name={t("launch_to_note")} on={note} onPress={() => show("note")}>Note</Edge>
      <Edge id="stop" name={t("launch_stop_all")} off={stopped} onPress={stopAllPads}>{t("launch_stop_short")}</Edge>
      {/* Clips: schneidet mit, welche Pads laufen. Töne: nimmt sie auf der gewählten Spur auf. Läuft eine Aufnahme in ein Pad, beendet er sie. */}
      <Edge
        id="record" on={red} color={RED} off={taping === "ending" || (note && !red && !armed)}
        name={taping !== "off" ? t("launch_record_stop") : recording ? t("record_stop_hint") : capturing ? t("launch_capture_stop") : !note ? t("launch_capture_hint") : armed ? t("record_hint", { name: armed.name || t("track_unnamed") }) : t("record_no_track")}
        onPress={() => {
          if (taping !== "off") stopPadRecording()
          else if (recording) stopAny()
          else if (capturing) stopCapture()
          else if (!note) startCapture()
          else if (armed) void startRecording(armed.id)
        }}
      ><span className="text-[1.6em]">{red ? "●" : "○"}</span></Edge>
      <span aria-hidden className="grid place-items-center text-[clamp(7px,1.3cqmin,11px)] font-black tracking-tight text-[#9aa7bc]">HYDRA</span>
      {/* Pads links, Randknöpfe rechts: Die Pads belegen acht Spalten und Zeilen. */}
      {children}
      {view === "mixer"
        ? MIX_FUNCTIONS.map((what) => {
          const send = MIX_SENDS[what]
          const title = send ? `${t(`launch_mix_${what}`)}: ${t(`fx_${send}`)}` : t(`launch_mix_${what}`)
          return <Edge key={what} id={what} name={title} on={mix === what} color="#ffffff" onPress={() => useDevice.setState({ mix: mix === what ? null : what })}>{t(`launch_mix_${what}`)}</Edge>
        })
        : SLOTS.map((slot) => (
          <Edge key={slot} id={`scene-${slot}`} name={t("launch_scene", { slot })} on={playsRow(slot)} off={!song.tracks.some((x) => x.slots?.[slot] !== undefined)} onPress={() => { startScene(slot); pulseWith(slot) }}>
            <span><span className="text-[1.3em]">❯</span> {slot}</span>
          </Edge>
        ))}
    </div>
  )
}
