import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { fillFromSong } from "../../edit/fillSlots"
import { SLOTS } from "../../edit/limits"
import { SCALE_KINDS, type ScaleKind } from "../../edit/scales"
import type { MidiTrack, Song } from "../../types"
import { editSong } from "../blockActions"
import { trackColor } from "../facts"
import { startCapture, stopCapture, useCapture } from "../launchCapture"
import { setOnlyPads, useLaunchpad } from "../launchpad"
import { cancelPadRecording, usePadRecorder } from "../launchRecord"
import { useHarmony } from "../piano/harmony/harmonyStore"
import { useKeys } from "../record/keysModel"
import { useInputTrack } from "../record/RecordGroup"
import { useRecorder } from "../record/recorderState"
import { useSamples } from "../beat/sampleStore"
import { useStudio } from "../store"
import { chooseTrack } from "../trackChoice"
import { Device } from "./Device"
import { clampFrom, lanesOf, SIDE, type Lane } from "./deviceModel"
import { playScale, useDevice } from "./deviceStore"
import { addLoopTrack, loopAt, showLoop, useLoopSpot } from "./loopActions"
import { chooseEffect, isCalm, LIGHT_CHOICES, useLights, watchCalm, type LightChoice } from "./lightShow"
import { LoopPanel } from "./LoopPanel"
import { NotePads } from "./NotePads"
import { SessionPads } from "./SessionPads"

const ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const pick = "rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-1 text-xs text-[#e8eef8]"

/** Launchpad: das Gerät in der Mitte, links die Spuren, rechts Einstellungen und Hilfe */
export function LaunchPanel() {
  const song = useStudio((s) => s.song)
  return song ? <Launch key={song.id} song={song} /> : null
}

function Launch({ song }: { song: Song }) {
  const { view, mix, layout: chosen, first, from: wanted } = useDevice()
  const input = useInputTrack(song)
  useHarmony((s) => s.own)          // zeichnet neu, wenn sich die Leiter ändert
  const all = useMemo(() => lanesOf(song), [song])
  const from = clampFrom(wanted, all.length)
  const lanes = all.slice(from, from + SIDE)
  const armed = input ?? song.tracks.find((x): x is MidiTrack => x.kind === "midi") ?? null
  // Namen der Loops stehen in der Bibliothek.
  const projectId = useStudio((s) => s.projectId)
  const loops = song.tracks.some((x) => x.kind === "audio" && x.slots)
  useEffect(() => { if (loops) void useSamples.getState().load(projectId) }, [loops, projectId])
  const layout = armed?.instrument.drums ? "drums" : chosen
  const { root, kind } = playScale(song)
  const written = useMemo(() => ({ kind, root: (((root - (armed?.transpose ?? 0)) % 12) + 12) % 12 }), [kind, root, armed?.transpose])
  return (
    <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-2 text-xs text-[#9aa7bc] min-[900px]:grid-cols-[minmax(130px,1fr)_minmax(0,auto)_minmax(180px,1fr)] min-[900px]:overflow-hidden">
      <Tracks all={all} shown={lanes} armed={armed?.id} />
      <div className="order-first flex min-h-0 min-w-0 justify-center min-[900px]:order-none min-[900px]:h-full min-[900px]:w-[min(56vw,100vh)] min-[900px]:[container-type:size]">
        <div className="flex w-full max-w-[560px] flex-col gap-1 min-[900px]:w-[min(100cqw,calc(100cqh-18px))] min-[900px]:max-w-none">
          <Names lanes={view === "note" || (view === "mixer" && mix === "pan") ? [] : lanes} />
          <Device song={song} lanes={all} armed={armed} layout={layout} scale={written}>
            {view === "note" && armed
              ? <NotePads key={armed.id} track={armed} layout={layout} first={first[layout]} scale={written} />
              : <SessionPads song={song} lanes={lanes} mix={view === "mixer" ? mix : null} />}
          </Device>
        </div>
      </div>
      <Settings song={song} notes={view === "note"} drums={layout === "drums"} armed={armed} />
    </div>
  )
}

/** Spurnamen über den Spalten, so breit wie die Pads */
function Names({ lanes }: { lanes: readonly Lane[] }) {
  const { t } = useTranslation("tonstudio")
  return (
    <div aria-hidden className="grid h-[14px] shrink-0 grid-cols-9 gap-[0.9%] px-[1.8%] text-center text-[10px] font-bold leading-[14px]">
      {lanes.map(({ track, index }) => <span key={track.id} className="truncate" style={{ color: trackColor(track, index) }}>{track.name || t("track_unnamed")}</span>)}
    </div>
  )
}

/** Alle Spuren. Die gewählte spielt man in „Note“, die anderen acht gezeigten stehen auf den Pads. */
function Tracks({ all, shown, armed }: { all: readonly Lane[]; shown: readonly Lane[]; armed: string | undefined }) {
  const { t } = useTranslation("tonstudio")
  const taping = usePadRecorder((s) => s.state !== "off")
  const locked = useRecorder((s) => s.state !== "off") || taping
  return (
    <div role="group" aria-label={t("launch_tracks")} className="flex min-h-0 min-w-0 flex-col gap-1">
      <p><b className="text-[#e8eef8]">{t("launch_tracks")}</b> {t("launch_tracks_hint")}</p>
      <div className="flex min-h-0 gap-1 overflow-auto min-[900px]:flex-col">
        {all.map(({ track, index }) => (
          <button
            key={track.id} type="button" data-lane={track.id} aria-pressed={track.id === armed} disabled={locked} onMouseDown={(e) => e.preventDefault()}
            onClick={() => { chooseTrack(track.id); showLoop(track.kind === "audio" ? { trackId: track.id, slot: SLOTS.find((s) => track.slots?.[s]) ?? SLOTS[0] } : null); if (!shown.some((l) => l.track === track)) useDevice.setState({ from: clampFrom(all.findIndex((l) => l.track === track), all.length) }) }}
            className={`flex max-w-[160px] shrink-0 items-center gap-1.5 rounded-[4px] border px-2 py-1 text-left font-bold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] min-[900px]:max-w-none ${track.id === armed
              ? "border-[#69d7ff] bg-[#163248] text-[#c8f2ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))] text-[#9aa7bc] hover:text-[#e8eef8]"} ${shown.some((l) => l.track === track) ? "" : "opacity-60"}`}
          >
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: trackColor(track, index) }} />
            <span className="truncate">{track.name || t("track_unnamed")}</span>
          </button>
        ))}
      </div>
      <CockpitButton className="shrink-0 px-2 py-1" title={t("loop_track_hint")} onClick={() => { const id = addLoopTrack(t("loop_track_name")); if (id) useDevice.setState({ from: clampFrom(all.length, all.length + 1), view: "session" }) }}>+ {t("loop_track")}</CockpitButton>
    </div>
  )
}

function Lights() {
  const { t } = useTranslation("tonstudio")
  const effect = useLights((s) => s.effect)
  const calm = useSyncExternalStore(watchCalm, isCalm)
  return (
    <div className="flex flex-col items-start gap-1.5">
      <label className="flex items-center gap-2">
        <b className="text-[#e8eef8]">{t("launch_light")}</b>
        <select data-lights value={effect} onChange={(e) => chooseEffect(e.target.value as LightChoice)} className={pick}>{LIGHT_CHOICES.map((x) => <option key={x} value={x}>{t(`launch_light_${x}`)}</option>)}</select>
      </label>
      {calm && effect !== "off" && <p>{t("launch_light_calm")}</p>}
    </div>
  )
}

function Settings({ song, notes, drums, armed }: { song: Song; notes: boolean; drums: boolean; armed: MidiTrack | null }) {
  const { t } = useTranslation("tonstudio")
  const onlyPads = useLaunchpad((s) => s.onlyPads)
  const { layout, arm } = useDevice()
  const taping = usePadRecorder((s) => s.state)
  const keys = useKeys((s) => s.open)
  const [told, tell] = useState("")
  const loop = loopAt(song, useLoopSpot((s) => s.spot))
  const { running, outcome } = useCapture()
  const { root, kind } = playScale(song)
  const empty = !song.tracks.some((x) => x.slots !== undefined)
  function fill() {
    let result = { rows: 0, dropped: false }
    let done = false
    editSong("launch_fill", (s) => { const { song: next, ...rest } = fillFromSong(s); result = rest; done = true; return next })
    if (!done) return
    tell(result.rows === 0 ? t("launch_fill_none") : `${t("launch_filled", { count: result.rows })}${result.dropped ? ` ${t("launch_fill_dropped")}` : ""}`)
  }
  const setScale = (own: { root: number; kind: ScaleKind }) => useHarmony.setState({ own })
  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
      {loop && !notes && <LoopPanel key={`${loop.track.id} ${loop.slot}`} song={song} {...loop} />}
      <div className="flex flex-col items-start gap-1.5">
        <CockpitButton tone={empty ? "primary" : "default"} title={t("launch_fill_hint")} onClick={fill}>{t("launch_fill")}</CockpitButton>
        <p role="status">{told || (empty ? t("launch_empty_song") : "")}</p>
      </div>
      <div className="flex flex-col items-start gap-1.5">
        <CockpitButton tone={running ? "danger" : "default"} aria-pressed={running} data-capture={running || undefined} title={t("launch_capture_hint")} onClick={() => (running ? stopCapture() : startCapture())}>{running ? t("launch_capture_stop") : t("launch_capture")}</CockpitButton>
        <p role="status">{running ? t("launch_capture_on") : outcome === "taken" ? onlyPads ? t("launch_capture_taken_only") : t("launch_capture_taken") : outcome === "none" ? t("launch_capture_none") : outcome === "kept" ? t("launch_capture_kept") : ""}</p>
      </div>
      <div className="flex flex-col items-start gap-1.5">
        {taping !== "off" ? <CockpitButton onClick={cancelPadRecording}>{t("launch_record_cancel")}</CockpitButton> : (
          <CockpitButton
            tone={armed && arm === armed.id ? "danger" : "default"} disabled={!armed} aria-pressed={armed !== null && arm === armed.id} data-arm title={t("launch_arm_hint")}
            onClick={() => useDevice.setState(armed && arm !== armed.id ? { arm: armed.id, view: "session" } : { arm: null })}
          >{t("launch_arm")}</CockpitButton>
        )}
        <p role="status">{taping === "waiting" ? t("launch_tape_waiting") : taping === "recording" ? t("launch_tape_recording") : taping === "ending" ? t("launch_tape_ending") : armed && arm === armed.id ? t("launch_armed", { name: armed.name || t("track_unnamed") }) : ""}</p>
      </div>
      <label className="flex items-start gap-2" title={t("launch_only_hint")}>
        <input type="checkbox" checked={onlyPads} onChange={(e) => setOnlyPads(e.target.checked)} className="mt-0.5" />
        <span><b className="text-[#e8eef8]">{t("launch_only")}</b><br />{t("launch_only_hint")}</span>
      </label>
      {notes && !drums && (
        <div role="group" aria-label={t("launch_scale")} className="flex flex-col gap-1.5">
          <b className="text-[#e8eef8]">{t("launch_scale")}</b>
          <div className="flex gap-1">
            {(["scale", "chromatic"] as const).map((x) => <CockpitButton key={x} className="px-2 py-1" tone={layout === x ? "primary" : "default"} aria-pressed={layout === x} onClick={() => useDevice.setState({ layout: x })}>{t(`launch_layout_${x}`)}</CockpitButton>)}
          </div>
          <div className="flex gap-1">
            <select aria-label={t("launch_root")} value={root} onChange={(e) => setScale({ kind, root: Number(e.target.value) })} className={pick}>{ROOTS.map((r, i) => <option key={r} value={i}>{r}</option>)}</select>
            <select aria-label={t("launch_scale")} value={kind} onChange={(e) => setScale({ root, kind: e.target.value as ScaleKind })} className={`${pick} min-w-0 flex-1`}>{SCALE_KINDS.map((k) => <option key={k} value={k}>{t(`scale_kind_${k}`)}</option>)}</select>
          </div>
        </div>
      )}
      <Lights />
      <p>{keys ? t("launch_keys_taken") : notes ? t("launch_help_note") : t("launch_help_session")}</p>
    </div>
  )
}
