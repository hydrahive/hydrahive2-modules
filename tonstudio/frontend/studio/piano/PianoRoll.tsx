import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { takeFocus, useLower } from "../lowerStore"
import { audition, position, seek, usePlayer } from "../player"
import type { Song } from "../../types"
import { useSelection } from "../selection"
import { useStudio } from "../store"
import { xToTick } from "../timeline/view"
import { KEYS_WIDTH, RULER } from "./drawRoll"
import { ghostLayers } from "./harmony/ghosts"
import { harmonyOf, useHarmony } from "./harmony/harmonyStore"
import { placeStep, pressKey, stepLength, useStep } from "./input/stepStore"
import { LaneStrip } from "./lanes/LaneStrip"
import { useNoteSelection } from "./noteSelection"
import { PianoController } from "./pianoController"
import { pianoKeys } from "./pianoKeys"
import { PianoTools } from "./PianoTools"
import { openWindow } from "./toolWindows"
import { buildRoll, chosenPart, VELOCITY, type Roll } from "./roll"

const BAR = 12
/** Ein Finger, der weniger weit wandert, tippt. */
const TAP_PX = 8
const focus = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
const held = (e: PointerEvent) => ({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })

/** Pianorolle des ausgewählten Blocks. Ohne Auswahl bleibt der zuletzt gezeigte stehen. `tools`: Platz für die Werkzeuge */
export function PianoRoll({ tools }: { tools: HTMLElement | null }) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const ids = useSelection((s) => s.ids)
  const [last, setLast] = useState({ songId: "", partId: "" })
  // Blöcke heißen in jedem Song gleich, deshalb gehört der Song dazu.
  const found = chosenPart(song, ids) ?? (last.songId === song?.id ? chosenPart(song, new Set([last.partId])) : null)
  if (song && found && (last.songId !== song.id || last.partId !== found.part.id)) setLast({ songId: song.id, partId: found.part.id })
  const track = found?.track
  const part = found?.part
  const roll = useMemo(() => (song && track && part ? buildRoll(song, track, part) : null), [song, track, part])
  if (!roll) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center p-4 text-center">
        <div>
          <p className="text-sm font-black text-[#e8eef8]">{t("piano_empty")}</p>
          <p className="mt-1 text-sm text-[#9aa7bc]">{t("piano_empty_text")}</p>
        </div>
      </div>
    )
  }
  return <RollView song={song!} roll={roll} tools={tools} />
}

function RollView({ song, roll, tools }: { song: Song; roll: Roll; tools: HTMLElement | null }) {
  const { t } = useTranslation("tonstudio")
  const [controller] = useState(() => new PianoController())
  const playing = usePlayer((s) => s.state === "playing")
  const asked = useLower((s) => s.focus)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const cursor = useRef<HTMLDivElement>(null)
  const across = useRef<HTMLDivElement>(null)
  const down = useRef<HTMLDivElement>(null)
  /** Worauf gedrückt wurde. Dabei bleibt es, bis die Taste wieder los ist. */
  const zone = useRef<"keys" | "ruler" | "notes" | "touch" | null>(null)
  const finger = useRef({ x: 0, y: 0, moved: false })
  const key = useRef(-1)
  const trackId = roll.track.id
  const { mode, own, shape, inversion, ghosts } = useHarmony()
  const harmony = useMemo(() => harmonyOf({ mode, own, shape, inversion }, song, roll.track), [mode, own, shape, inversion, song, roll.track])
  const layers = useMemo(() => ghostLayers(song, roll, ghosts), [song, roll, ghosts])
  const step = useStep()

  useEffect(() => controller.setRoll(roll), [controller, roll])
  useEffect(() => controller.setHarmony(harmony, layers), [controller, harmony, layers])
  useEffect(() => {
    const mine = step.on && step.patternId === roll.part.pattern_id
    controller.setWrite(mine ? { tick: step.cursor.tick, length: stepLength(step), keys: step.chord } : null)
  }, [controller, step, roll.part.pattern_id])
  useEffect(() => { controller.sound = (pitches, velocity) => void audition(trackId, pitches, velocity) }, [controller, trackId])
  useEffect(() => controller.setPlayer({ playing, position, seek }), [controller, playing])
  useEffect(() => useNoteSelection.subscribe(() => controller.invalidate()), [controller])
  useEffect(() => () => openWindow(null), [])          // sonst ginge es beim nächsten Öffnen von selbst wieder auf
  useEffect(() => controller.attach({
    box: box.current!, canvas: canvas.current!, cursor: cursor.current!, across: across.current!, down: down.current!,
  }), [controller])
  useEffect(() => { if (asked && takeFocus()) box.current?.focus({ preventScroll: true }) }, [asked])

  // React meldet das Mausrad passiv an, dann ließe sich der Zoom der ganzen Seite nicht verhindern.
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? controller.height : 1
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect()
        const factor = Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.005)
        const x = e.clientX - r.left - KEYS_WIDTH
        if (x < 0) controller.zoomRows(factor, e.clientY - r.top - RULER)
        else controller.zoom(factor, x)
      } else if (e.shiftKey) controller.panBy((e.deltaX || e.deltaY) * unit, 0)
      else controller.panBy(e.deltaX * unit, e.deltaY * unit)
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  }, [controller])

  /** Stelle ab der linken oberen Ecke der Notenfläche */
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect()
    return [e.clientX - r.left - KEYS_WIDTH, e.clientY - r.top - RULER] as const
  }
  function strike(y: number) {
    const pitch = controller.pitchAt(Math.min(Math.max(0, y), controller.height - 1))
    if (pitch === key.current) return
    key.current = pitch
    controller.hover(pitch)
    void audition(trackId, pitch, VELOCITY)
  }

  /** Setzt den Abspielstrich, bei der Schritt-Eingabe auch die Schreibstelle. */
  function ruler(x: number) {
    controller.seekTo(x)
    if (step.on) placeStep(controller.cellAt(xToTick(controller.view, x)).from)
  }

  function press(e: PointerEvent) {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const [x, y] = at(e)
    if (y < 0) {
      if (x < 0) return
      zone.current = "ruler"
      ruler(x)
    } else if (x < 0) {
      zone.current = "keys"
      key.current = -1
      strike(y)
      if (step.on) pressKey(key.current)
    } else if (e.pointerType === "touch") {
      zone.current = "touch"
      finger.current = { x: e.clientX, y: e.clientY, moved: false }
    } else {
      zone.current = "notes"
      controller.tool.down(x, y, held(e))
    }
  }
  function move(e: PointerEvent) {
    const [x, y] = at(e)
    if (zone.current === "ruler") return ruler(Math.min(Math.max(0, x), controller.view.width))
    if (zone.current === "keys") return strike(y)
    if (zone.current === "touch") {
      const f = finger.current
      if (!f.moved && Math.hypot(e.clientX - f.x, e.clientY - f.y) < TAP_PX) return
      controller.panBy(f.x - e.clientX, f.y - e.clientY)
      finger.current = { x: e.clientX, y: e.clientY, moved: true }
      return
    }
    controller.hover(y < 0 ? -1 : controller.pitchAt(y))
    if (zone.current === "notes" || (x >= 0 && y >= 0)) controller.tool.move(x, y, held(e))
    else {
      controller.tool.leave()
      controller.setCursor("pointer")
    }
  }
  function release(e: PointerEvent) {
    const [x, y] = at(e)
    if (zone.current === "touch" && !finger.current.moved) controller.tool.down(x, y, held(e))
    if (zone.current === "notes" || (zone.current === "touch" && !finger.current.moved)) controller.tool.up()
    zone.current = null
  }

  const label = t("piano_notes", { name: roll.pattern.name || t("piano_unnamed"), count: roll.pattern.notes.length })
  return (
    <div data-piano className="flex min-h-0 flex-1 flex-col" onKeyDown={(e) => pianoKeys(e, controller)} onKeyUp={(e) => pianoKeys(e, controller)}>
      {tools && createPortal(<PianoTools controller={controller} roll={roll} />, tools)}
      <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: `minmax(0, 1fr) ${BAR}px`, gridTemplateRows: `minmax(0, 1fr) auto ${BAR}px` }}>
        <div
          ref={box} role="application" tabIndex={0} aria-label={label} title={t("piano_hint")}
          className={`relative min-h-0 min-w-0 touch-none select-none overflow-hidden ${focus}`}
          onPointerDown={press} onPointerMove={move} onPointerUp={release}
          onPointerCancel={() => { zone.current = null; controller.tool.cancel() }}
          onPointerLeave={() => { if (zone.current === null) controller.hover(-1) }}
          onDoubleClick={(e) => {
            const [x, y] = at(e)
            if (x >= 0 && y >= 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) controller.tool.double(x, y)
          }}
        >
          <canvas ref={canvas} aria-hidden className="absolute left-0 top-0 block" />
          <div ref={cursor} aria-hidden className="pointer-events-none absolute left-0 h-full" style={{ top: RULER, visibility: "hidden" }}>
            <div className="absolute -left-px h-full w-0.5 bg-white/80" />
          </div>
        </div>
        <div ref={down} tabIndex={-1} aria-hidden className="overflow-x-hidden overflow-y-scroll bg-[rgb(var(--hh-s-tief,13_20_32))]" style={{ scrollbarWidth: "thin" }}><div className="w-px" /></div>
        <LaneStrip controller={controller} roll={roll} bar={BAR} />
        <div ref={across} tabIndex={-1} aria-hidden className="overflow-x-scroll overflow-y-hidden bg-[rgb(var(--hh-s-tief,13_20_32))]" style={{ marginLeft: KEYS_WIDTH, scrollbarWidth: "thin" }}><div className="h-px" /></div>
      </div>
    </div>
  )
}
