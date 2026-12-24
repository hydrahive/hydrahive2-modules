import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { placeText } from "../../core/barText"
import { curveOf, knobValue } from "../../edit/automation"
import { effectOf } from "../../edit/effectModel"
import { channelOf, switchEffect } from "../../edit/effects"
import type { Song } from "../../types"
import { editSong } from "../blockActions"
import { trackColor } from "../facts"
import { takeFocus, useLower } from "../lowerStore"
import type { Place } from "../Menu"
import { byMenuKey } from "../menuKey"
import { useStudio } from "../store"
import type { TimelineController } from "../timeline/controller"
import { useTrackChoice } from "../trackChoice"
import { automationKeys } from "./automationKeys"
import { choosePoints, chosenOf, ownerKey, paramAt, targetOf, useAutomation } from "./automationStore"
import { AutomationTools } from "./AutomationTools"
import { CurveMenu } from "./CurveMenu"
import { CurveTool, FINGER_PX } from "./curveTool"
import { PAD, shareToY } from "./drawCurve"
import { marksOf, partsOf, shareOf } from "./paramModel"
import { PointFields } from "./PointFields"
import { useParamText } from "./useParamText"

/** Zwischen zwei Zahlen an der Höhe mindestens so viele Pixel */
const MARK_PX = 17
/** Bis die Lage der Zeitachse bekannt ist */
const START = { left: 400, width: 0 }
const held = (e: PointerEvent) => ({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })

/** Automations-Kurven unter der Zeitachse, genau in ihrer Flucht. `tools`: Platz für die Kopfzeile */
export function AutomationPanel({ controller, tools }: { controller: TimelineController; tools: HTMLElement | null }) {
  const song = useStudio((s) => s.song)
  return song ? <Panel key={song.id} song={song} controller={controller} tools={tools} /> : null
}

function Panel({ song, controller, tools }: { song: Song; controller: TimelineController; tools: HTMLElement | null }) {
  const { t } = useTranslation("tonstudio")
  const text = useParamText()
  const state = useAutomation()
  const trackId = useTrackChoice((s) => s.id)
  const asked = useLower((s) => s.focus)
  const target = targetOf(song, state.owner, trackId)
  const [key, param] = [ownerKey(target), paramAt(target, state.param)]
  // Bleibt dasselbe Objekt, solange es derselbe Kanalzug und Regler ist.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spot = useMemo(() => ({ owner: target, param }), [key, param])
  const { owner } = spot
  const curve = curveOf(song, owner, param)
  const chosen = chosenOf(curve, state.chosen)
  const knob = knobValue(song, owner, param) ?? 0

  const [tool] = useState(() => new CurveTool(controller))
  const [at, setAt] = useState(START)
  const [height, setHeight] = useState(0)
  const [menu, setMenu] = useState<Place | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const cursor = useRef<HTMLDivElement>(null)
  const toArea = useCallback(() => box.current?.focus({ preventScroll: true }), [])

  const strip = owner.kind === "master" ? undefined : channelOf(song, owner)
  const index = owner.kind === "master" ? -1 : song.tracks.findIndex((x) => (owner.kind === "track" ? x.id === owner.id : x.group === owner.id))
  const group = owner.kind === "group" ? song.groups?.find((g) => g.id === owner.id) : undefined
  const color = group?.color ?? (index < 0 ? "#e8eef8" : trackColor(song.tracks[index], index))
  const ownerName = owner.kind === "master" ? t("mixer_master") : owner.kind === "group" ? group?.name || t("group_unnamed") : song.tracks[index]?.name || t("track_unnamed")
  const parts = partsOf(param)
  const resting = curve && parts.area === "effects" && !effectOf(strip?.effects, parts.effect).on ? parts.effect : null
  const marks = useMemo(() => marksOf(param, MARK_PX / Math.max(1, height - 2 * PAD)), [param, height])
  const map = song.signature_map

  useLayoutEffect(() => {
    const measure = () => {
      const place = controller.place()
      if (!place || !root.current) return
      const left = Math.max(0, Math.round((place.left - root.current.getBoundingClientRect().left) * 100) / 100)
      setAt((now) => (now.left === left && now.width === place.width ? now : { left, width: place.width }))
    }
    tool.onPaint = measure
    tool.attach(canvas.current, cursor.current)
    controller.setFollower(tool)
    measure()
    const size = new ResizeObserver(() => { setHeight(box.current!.clientHeight); measure() })
    size.observe(box.current!)
    size.observe(root.current!)
    return () => {
      size.disconnect()
      tool.cancel()
      tool.attach(null, null)
      controller.setFollower(null)
    }
  }, [controller, tool])
  useEffect(() => tool.resize(height), [tool, height])
  useEffect(() => tool.setLook({
    spot, color, knob, marks, note: (tick, value) => `${placeText(map, tick)} · ${text.value(param, value)}`, kindName: (kind) => t(`kind_${kind}`),
  }), [tool, spot, color, knob, marks, map, text, param, t, curve])
  useEffect(() => useAutomation.subscribe(() => tool.refresh()), [tool])
  useEffect(() => { if (asked && takeFocus()) toArea() }, [asked, toArea])
  // Beim Verlassen: Eine unsichtbare Auswahl soll keine Blöcke abwählen und nichts löschen.
  useEffect(() => () => choosePoints([]), [])

  // React meldet das Mausrad passiv an, dann ließe sich der Zoom der ganzen Seite nicht verhindern.
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? controller.view.width : 1
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        controller.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.005), e.clientX - el.getBoundingClientRect().left)
        return
      }
      const sideways = e.shiftKey ? e.deltaX || e.deltaY : e.deltaX
      if (!sideways) return
      e.preventDefault()
      controller.scrollBy(sideways * unit)
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  }, [controller])

  const pointOf = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top] as const
  }
  function openMenu(e: MouseEvent) {
    e.preventDefault()
    tool.cancel()
    const r = box.current!.getBoundingClientRect()
    if (byMenuKey(e)) return setMenu({ x: r.left + 20, y: r.top + 20 })
    // Rechtsklick auf einen Punkt außerhalb der Auswahl meint nur ihn.
    const hit = tool.hit(...pointOf(e), FINGER_PX)
    if (hit && !state.chosen.has(hit.tick)) choosePoints([hit.tick])
    setMenu({ x: e.clientX, y: e.clientY })
  }
  const onKeys = (e: React.KeyboardEvent) => automationKeys(e, controller, tool, spot, knob, e.target === box.current)
  const say = (p: (typeof chosen)[number]) => `${placeText(map, p.tick)}, ${text.value(param, p.value)}${p.hold ? `, ${t("automation_holds")}` : ""}`
  const label = t("automation_area", { param: text.name(param), name: ownerName, count: curve?.points.length ?? 0 })
  return (
    <div ref={root} data-automation tabIndex={-1} className="flex min-h-0 flex-1 outline-none" onKeyDown={onKeys} onKeyUp={onKeys}>
      {tools && createPortal(<AutomationTools song={song} spot={spot} text={text} />, tools)}
      <div className="relative shrink-0" style={{ width: at.left }}>
        <div className="absolute inset-y-0 left-0 right-16 flex flex-col gap-1.5 overflow-y-auto px-3 py-2 text-xs text-[#9aa7bc]">
          <p className="truncate font-black text-[#e8eef8]" title={`${ownerName}: ${text.name(param)}`}>
            <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: color }} />{ownerName}: {text.name(param)}
          </p>
          {resting && (
            <p data-rests className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#fbbf24]">
              {t("automation_rests", { name: t(`fx_${resting}`) })}
              <CockpitButton className="px-2 py-0.5" onClick={() => { toArea(); if (owner.kind !== "master") editSong("fx_switch", (s) => switchEffect(s, owner, resting, true)) }}>{t("fx_switch_on", { name: t(`fx_${resting}`) })}</CockpitButton>
            </p>
          )}
          {curve && !curve.on && <p data-off>{t("automation_is_off", { value: text.value(param, knob) })}</p>}
          <p role="status" className="text-[#c8f2ff]">{chosen.length === 1 ? say(chosen[0]) : chosen.length > 1 ? t("automation_chosen", { count: chosen.length }) : ""}</p>
          {chosen.length > 0
            ? <PointFields spot={spot} points={chosen} map={map} end={() => controller.scene?.end ?? 0} onLeave={toArea} />
            : <p id="automation-help">{t("automation_help")}</p>}
        </div>
        <div aria-hidden data-marks className="absolute inset-y-0 right-0 w-16 border-r border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-kopf,31_42_61))] text-right text-[10px] tabular-nums text-[#9aa7bc]">
          {height > 0 && marks.map((value) => (
            <span key={value} className="absolute right-1.5 -translate-y-1/2 whitespace-nowrap leading-none" style={{ top: shareToY(shareOf(param, value), height) }}>{text.value(param, value)}</span>
          ))}
        </div>
      </div>
      <div
        ref={box} data-curve={`${key} ${param}`} role="application" tabIndex={0} aria-label={label} aria-describedby={chosen.length === 0 ? "automation-help" : undefined}
        className="relative min-h-0 shrink-0 cursor-crosshair touch-none select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]" style={{ width: at.width }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          toArea()
          e.currentTarget.setPointerCapture(e.pointerId)
          tool.down(...pointOf(e), held(e), e.pointerType === "touch" ? FINGER_PX : undefined)
        }}
        onPointerMove={(e) => { if (e.isPrimary) tool.move(...pointOf(e), held(e)) }}
        onPointerUp={(e) => { if (e.button === 0 && e.isPrimary) tool.up() }} onPointerCancel={() => tool.cancel()} onPointerLeave={() => tool.leave()}
        onDoubleClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) tool.double(...pointOf(e), (e.nativeEvent as globalThis.PointerEvent).pointerType === "touch" ? FINGER_PX : undefined) }}
        onContextMenu={openMenu}
      >
        <canvas ref={canvas} aria-hidden className="absolute left-0 top-0 block" />
        <div ref={cursor} aria-hidden className="pointer-events-none absolute left-0 top-0 h-full" style={{ visibility: "hidden" }}>
          <div className="absolute -left-px h-full w-0.5 bg-white/80" />
        </div>
        {!curve && (
          <p data-start className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4 text-center text-xs text-[#c8f2ff]">
            <span className="rounded-[4px] bg-[rgb(var(--hh-s-kopf,31_42_61))] px-2 py-1">{t("automation_start", { value: text.value(param, knob) })}</span>
          </p>
        )}
      </div>
      {menu && <CurveMenu place={menu} spot={spot} knob={knob} tick={() => controller.splitTick()} onClose={() => { setMenu(null); toArea() }} />}
    </div>
  )
}
