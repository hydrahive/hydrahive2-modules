import { Hand } from "lucide-react"
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { rowName } from "../beat/drumNames"
import { pickRow } from "../beat/laneStore"
import { useRowSamples } from "../beat/rowSamples"
import { VELOCITY, type Roll } from "../piano/roll"
import { openWindow, useToolWindow } from "../piano/toolWindows"
import { ToolWindow, useKept } from "../piano/ToolWindow"
import { heardAt } from "../player"
import { playIn, watchPlayed } from "../record/playIn"
import { firstPitch, movePads, PAD_CODES, PAD_COUNT, PAD_ORDER, touchVelocity, type PadCode } from "./padModel"
import { useKeyLabels } from "./useKeyLabels"

const ACCENT = 127
/** So lange klingt ein Pad, das ohne Zeiger ausgelöst wird (Eingabetaste, Vorleser) */
const TAP_MS = 130

/** Knopf und Fenster mit 16 Pads zum Anspielen der Spur */
export function PadWindow({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const open = useToolWindow((s) => s.open === "pads")
  return (
    <ToolWindow
      label={t("pads")} hint={t("pads_hint")} icon={<Hand size={13} aria-hidden />} width={360} open={open} onOpen={(on) => openWindow(on ? "pads" : null)}
      title={<p className="min-w-0 truncate font-black text-[#e8eef8]">{t("pads_of", { name: roll.track.name || t("track_unnamed") })}</p>}
    ><Pads key={roll.track.id} roll={roll} /></ToolWindow>
  )
}

/** Eingaben haben eigene Tasten, sonst gelten die Pads im Fenster und im Raster. Dort hält sich die Zeitachse heraus. */
function plays(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.closest("input:not([type=range]), textarea, select, [role=menu]")) return false
  return target.closest("[data-pads], [data-beat], [role=dialog]:has([data-pads])") !== null
}

function Pads({ roll }: { roll: Roll }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { id, instrument: { drums } } = roll.track
  const [{ first }, keep] = useKept(drums ? "pads-drums" : "pads-notes", { first: firstPitch(drums) })
  const [lit, setLit] = useState<ReadonlySet<number>>(new Set())
  const label = useKeyLabels(i18n.language.startsWith("de"))
  /** Ton je gedrückter Taste und je Finger: Wer beim Halten blättert, lässt trotzdem den richtigen los. */
  const down = useRef(new Map<string | number, number>())
  useEffect(() => watchPlayed((trackId, pitch, on) => {
    if (trackId === id) setLit((now) => new Set(on ? [...now, pitch] : [...now].filter((p) => p !== pitch)))
  }), [id])

  const hit = useCallback((from: string | number, pitch: number, velocity: number, stamp?: number) => {
    down.current.set(from, pitch)
    playIn(id, { type: "on", pitch, velocity, time: heardAt(stamp) })
    pickRow(pitch)
  }, [id])
  const lift = useCallback((from: string | number, stamp?: number) => {
    const pitch = down.current.get(from)
    if (pitch === undefined) return
    down.current.delete(from)
    playIn(id, { type: "off", pitch, time: heardAt(stamp) })
  }, [id])

  // Vor allen anderen Tasten der Seite, aber nur ohne Strg, Alt und Cmd: Strg+C bleibt Kopieren.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const nr = PAD_CODES.indexOf(e.code as PadCode)
      if (nr < 0 || e.ctrlKey || e.metaKey || e.altKey || !plays(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) hit(e.code, first + nr, e.shiftKey ? ACCENT : VELOCITY, e.timeStamp)
    }
    document.addEventListener("keydown", onKey, { capture: true })
    return () => document.removeEventListener("keydown", onKey, { capture: true })
  }, [first, hit])
  // Loslassen zählt überall, auch wenn der Fokus inzwischen woanders liegt.
  useEffect(() => {
    const held = down.current
    const onUp = (e: KeyboardEvent) => lift(e.code, e.timeStamp)
    const all = () => { for (const from of [...held.keys()]) lift(from) }
    document.addEventListener("keyup", onUp, { capture: true })
    window.addEventListener("blur", all)
    return () => {
      all()
      document.removeEventListener("keyup", onUp, { capture: true })
      window.removeEventListener("blur", all)
    }
  }, [lift])

  function press(e: PointerEvent, pitch: number) {
    if (e.button !== 0) return
    const { top, height } = e.currentTarget.getBoundingClientRect()
    e.currentTarget.setPointerCapture(e.pointerId)
    hit(e.pointerId, pitch, e.shiftKey ? ACCENT : touchVelocity(1 - (e.clientY - top) / height), e.timeStamp)
  }
  const samples = useRowSamples(roll.track)
  /** Liegt ein eigenes Sample auf dem Pad, heißt es wie dieses. */
  const name = (pitch: number) => samples(pitch).sample ?? rowName(pitch, drums, i18n.language)
  const move = (by: 1 | -1) => {
    const next = movePads(first, drums, by)
    const label = by < 0 ? t("pads_lower") : t("pads_higher")
    return <CockpitButton className="px-2 py-1" disabled={next === first} aria-label={label} title={label} onClick={() => keep({ first: next })}>{by < 0 ? "−" : "+"}</CockpitButton>
  }
  return (
    <div data-pads className="flex flex-col gap-2">
      <div role="group" aria-label={t("pads")} className="grid touch-none select-none grid-cols-4 gap-1.5">
        {PAD_ORDER.map((nr) => {
          const pitch = first + nr
          return (
            <button
              key={nr} type="button" data-pad={pitch} data-lit={lit.has(pitch) || undefined} aria-label={t("pad_play", { name: name(pitch) })}
              onPointerDown={(e) => press(e, pitch)} onPointerUp={(e) => lift(e.pointerId, e.timeStamp)} onPointerCancel={(e) => lift(e.pointerId)}
              // Enter meldet einen Klick ohne Zeiger. Mit Maus und Finger klang das Pad schon beim Drücken.
              onClick={(e) => { if (e.detail === 0) { hit("tap", pitch, VELOCITY); setTimeout(() => lift("tap"), TAP_MS) } }}
              style={lit.has(pitch) ? { backgroundColor: roll.color, color: "#0d1420" } : undefined}
              className="flex h-14 min-w-0 flex-col justify-between rounded-[6px] border border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-innen,17_24_39))] p-1 text-left text-[#e8eef8] outline-none hover:border-[#69d7ff]/70 focus-visible:ring-2 focus-visible:ring-[#69d7ff]"
            >
              <span lang={i18n.language} className="line-clamp-2 hyphens-auto break-words text-[10px] font-bold leading-3">{name(pitch)}</span>
              <kbd aria-hidden className="self-end font-sans text-[10px] opacity-70">{label(PAD_CODES[nr])}</kbd>
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-1.5">
        {move(-1)}
        <span className="min-w-0 flex-1 truncate text-center" role="status">{t("pads_range", { from: name(first), to: name(first + PAD_COUNT - 1) })}</span>
        {move(1)}
      </div>
      <p>{t("pads_keys")}</p>
    </div>
  )
}
