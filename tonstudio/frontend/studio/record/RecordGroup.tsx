import { Circle, History, Piano } from "lucide-react"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { MidiTrack, Song } from "../../types"
import { MidiWindow } from "../midi/MidiWindow"
import { useMidiInput } from "../midi/useMidiInput"
import { usePadRecorder } from "../padRecorder"
import { chosenTrack, useTrackChoice } from "../trackChoice"
import { startOn, stopAny } from "./anyRecording"
import { inputTrack } from "./inputTrack"
import { showKeys, useKeys } from "./keysModel"
import { RecordOptions } from "./RecordOptions"
import { captureLast } from "./recorder"
import { useRecorder } from "./recorderState"

export function useInputTrack(song: Song): MidiTrack | null {
  const recording = useRecorder((s) => s.trackId)
  const pad = usePadRecorder((s) => s.trackId)
  return inputTrack(song, recording ?? pad, useTrackChoice((s) => s.id))
}

/** Einspielen in der Transportleiste. `taken`: Gehört eine Buchstabentaste gerade jemand anderem? */
export function RecordGroup({ song, taken }: { song: Song; taken: (target: EventTarget | null) => boolean }) {
  const { t } = useTranslation("tonstudio")
  const track = useInputTrack(song)
  const { state, takes, trackId: busy } = useRecorder()
  const chosen = useTrackChoice((s) => s.id)
  /** Hier nimmt der Knopf auf: MIDI-Spuren die gespielten Noten, Audiospuren das Mikrofon. */
  const target = song.tracks.find((x) => x.id === busy) ?? chosenTrack(song, chosen)
  const keys = useKeys((s) => s.open)
  const on = state !== "off"
  const taping = usePadRecorder((s) => s.state !== "off")
  const id = track?.id
  useMidiInput(id)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyR" || e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || taken(e.target)) return
      if (useRecorder.getState().state !== "off") stopAny()
      else if (target) void startOn(target)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [target, taken])

  const name = track?.name || t("track_unnamed")
  const about = on ? t("record_stop_hint") : !target ? t("record_no_track") : target.kind === "audio" ? t("mic_record_hint", { name: target.name || t("track_unnamed") }) : t("record_hint", { name })
  return (
    <div role="group" aria-label={t("record_group")} className="flex flex-wrap items-center gap-1">
      <CockpitButton
        tone={on ? "danger" : "default"} disabled={!on && !target} aria-pressed={on} data-record={state} title={about} className="flex items-center gap-1.5"
        onClick={() => { if (on) stopAny(); else if (target) void startOn(target) }}
      >
        <Circle size={12} aria-hidden fill="currentColor" className={`text-rose-400 ${state === "recording" ? "motion-safe:animate-pulse" : ""}`} />{t("record")}
      </CockpitButton>
      <CockpitButton className="px-2" disabled={on || taping || !track} aria-label={t("record_last")} title={t("record_last_hint", { name })} onClick={() => id !== undefined && captureLast(id)}><History size={14} aria-hidden /></CockpitButton>
      <RecordOptions song={song} kind={target?.kind ?? "midi"} />
      <CockpitButton className="px-2" disabled={!track} tone={keys ? "primary" : "default"} aria-pressed={keys} aria-label={t("keys")} title={t("keys_open_hint")} onClick={() => showKeys(!keys)}><Piano size={14} aria-hidden /></CockpitButton>
      <MidiWindow track={track} />
      <span role="status" className="text-xs text-rose-200">
        {/* Sichtbar ist es am Knopf. Als Text bräche die Leiste mitten in der Aufnahme um. */}
        {state === "recording" && <span className="sr-only">{t("record_on")}</span>}
        {!on && takes && takes.slots.length > 0 && t("record_takes", { slots: takes.slots.join(", ") })}
        {!on && takes && takes.dropped > 0 && ` ${t("record_dropped", { count: takes.dropped })}`}
      </span>
    </div>
  )
}
