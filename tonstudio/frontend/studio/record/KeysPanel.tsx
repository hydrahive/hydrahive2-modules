import { X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { MidiTrack } from "../../types"
import { rowName } from "../beat/drumNames"
import { touchVelocity } from "../pads/padModel"
import { useKeyLabels } from "../pads/useKeyLabels"
import { useStep } from "../piano/input/stepStore"
import { pitchName, VELOCITY } from "../piano/roll"
import { useToolWindow } from "../piano/toolWindows"
import { useKept } from "../piano/ToolWindow"
import { heardAt } from "../player"
import { useWide } from "../wide"
import { BLACK_HEIGHT, KEY_CODES, keyAt, moveOctave, OCTAVE_DOWN, OCTAVE_UP, pcBase, pianoKeysFrom, showKeys, startPitch, whiteCount } from "./keysModel"
import { playIn, watchPlayed } from "./playIn"
import { usePcKeys } from "./usePcKeys"

/** So lange klingt ein Ton, der ohne Zeiger ausgelöst wird (Vorleser) */
const TAP_MS = 250

/** Klaviatur unter den Editoren. Sie zeigt auch, was von MIDI-Geräten und PC-Tasten kommt. Mit `key` je Spur benutzen. */
export function KeysPanel({ track }: { track: MidiTrack }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { id, instrument: { drums } } = track
  const octaves = useWide() ? 4 : 2
  const [{ first }, keep] = useKept(drums ? "keys-drums" : "keys-notes", { first: startPitch(drums) })
  const keys = useMemo(() => pianoKeysFrom(first, octaves), [first, octaves])
  const [lit, setLit] = useState<ReadonlySet<number>>(new Set())
  const label = useKeyLabels(i18n.language.startsWith("de"))
  const board = useRef<HTMLDivElement>(null)
  /** Ton je Finger */
  const fingers = useRef(new Map<number, number>())
  const pads = useToolWindow((s) => s.open === "pads")
  const step = useStep((s) => s.on)
  const pcKeys = !pads && !step
  const base = pcBase(first, drums)
  const move = useCallback((by: 1 | -1) => keep({ first: moveOctave(first, by, octaves) }), [first, octaves, keep])
  usePcKeys(id, base, pcKeys, move)

  useEffect(() => watchPlayed((trackId, pitch, down) => {
    if (trackId !== id) return
    setLit((now) => {
      const next = new Set(now)
      if (down) next.add(pitch)
      else next.delete(pitch)
      return next
    })
  }), [id])
  useEffect(() => {
    const held = fingers.current
    return () => {
      for (const pitch of held.values()) playIn(id, { type: "off", pitch, time: heardAt() })
      held.clear()
    }
  }, [id])

  const on = (pitch: number, velocity: number, stamp?: number) => playIn(id, { type: "on", pitch, velocity, time: heardAt(stamp) })
  const off = (pitch: number, stamp?: number) => playIn(id, { type: "off", pitch, time: heardAt(stamp) })
  /** Drücken oder über die Tasten streichen */
  function touch(e: PointerEvent) {
    const r = board.current!.getBoundingClientRect()
    const { pitch, share } = keyAt(keys, octaves, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
    const old = fingers.current.get(e.pointerId)
    if (old === pitch) return
    if (old !== undefined) off(old, e.timeStamp)
    fingers.current.set(e.pointerId, pitch)
    on(pitch, touchVelocity(share), e.timeStamp)
  }
  function lift(e: PointerEvent) {
    const pitch = fingers.current.get(e.pointerId)
    fingers.current.delete(e.pointerId)
    if (pitch !== undefined) off(pitch, e.timeStamp)
  }

  const nameOf = (pitch: number) => rowName(pitch, drums, i18n.language)
  const code = (pitch: number) => (pcKeys ? KEY_CODES[pitch - base] : undefined)
  const unit = 100 / whiteCount(octaves)
  const octave = (by: 1 | -1) => {
    const text = by < 0 ? t("keys_lower") : t("keys_higher")
    return <CockpitButton className="px-2 py-1" disabled={moveOctave(first, by, octaves) === first} aria-label={text} title={`${text} (${label(by < 0 ? OCTAVE_DOWN : OCTAVE_UP)})`} onClick={() => move(by)}>{by < 0 ? "−" : "+"}</CockpitButton>
  }
  return (
    <section aria-label={t("keys")} data-keys className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,23_32_48))] px-3 py-1.5 text-xs text-[#9aa7bc]">
      <div className="flex min-w-40 flex-1 flex-col gap-1">
        <p className="truncate font-black text-[#e8eef8]">{t("keys_of", { name: track.name || t("track_unnamed") })}</p>
        <div className="flex items-center gap-1.5">{octave(-1)}<span role="status" className="min-w-16 text-center tabular-nums">{pitchName(first)}–{pitchName(keys[keys.length - 1].pitch)}</span>{octave(1)}</div>
        <p>{pads ? t("keys_pads") : step ? t("keys_step") : t("keys_hint", { from: label(KEY_CODES[0]), to: label("KeyL"), down: label(OCTAVE_DOWN), up: label(OCTAVE_UP) })}</p>
      </div>
      <div
        ref={board} role="group" aria-label={t("keys")} className="relative h-20 w-full max-w-[900px] shrink touch-none select-none min-[900px]:w-[62%]"
        onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); touch(e) } }}
        onPointerMove={(e) => { if (fingers.current.has(e.pointerId)) touch(e) }}
        onPointerUp={lift} onPointerCancel={lift}
      >
        {keys.map(({ pitch, black, left, width }) => {
          const down = lit.has(pitch)
          const pc = code(pitch)
          return (
            <button
              key={pitch} type="button" tabIndex={-1} data-key={pitch} data-lit={down || undefined} aria-label={nameOf(pitch)} title={drums ? nameOf(pitch) : undefined}
              // Mit Maus und Finger klang die Taste schon beim Drücken.
              onClick={(e) => { if (e.detail === 0) { on(pitch, VELOCITY); setTimeout(() => off(pitch), TAP_MS) } }}
              style={{ left: `${left * unit}%`, width: `${width * unit}%`, height: black ? `${BLACK_HEIGHT * 100}%` : "100%" }}
              className={`absolute top-0 flex flex-col items-center justify-end rounded-b-[4px] border border-[#0d1420] pb-1 text-[10px] leading-3 ${black ? "z-[1]" : ""} ${down ? "bg-[#69d7ff] text-[#0d1420]" : black ? "bg-[rgb(var(--hh-s-kopf,31_42_61))] text-[#9aa7bc]" : "bg-[#e8eef8] text-[#44506a]"}`}
            >
              {pc && <kbd aria-hidden className="font-sans font-bold">{label(pc)}</kbd>}
              {!black && pitch % 12 === 0 && <span aria-hidden>{pitchName(pitch)}</span>}
            </button>
          )
        })}
      </div>
      <button type="button" aria-label={t("window_close", { name: t("keys") })} title={t("window_close", { name: t("keys") })} onClick={() => showKeys(false)} className="mr-8 self-start rounded-[4px] p-0.5 outline-none hover:text-[#e8eef8] focus-visible:ring-2 focus-visible:ring-[#69d7ff]"><X size={14} aria-hidden /></button>
    </section>
  )
}
