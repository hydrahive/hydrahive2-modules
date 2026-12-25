import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import type { Song } from "../../types"
import { getAudio, getClip } from "../clipboard"
import { useFolds } from "../folds"
import { byMenuKey } from "../menuKey"
import { selected, useSelection } from "../selection"
import { useStudio } from "../store"
import { useGhosts } from "../proposals/useGhosts"
import { showProposal } from "../proposals/window"
import { BlockMenu, type MenuPlace } from "./BlockMenu"
import { clipSources, clipWave, loadWaves, watchWaves } from "./clipWaves"
import { ZOOM_STEP, type TimelineController, type TimelinePlayer } from "./controller"
import { barBeat, barEnd } from "./grid"
import { BAR_HEIGHT, HEAD_HEIGHT, ROW_GAP, ROW_PITCH, RULER_HEIGHT } from "./layout"
import { buildScene, sameScene } from "./scene"
import { SectionBar } from "./SectionBar"
import { StripBar } from "./StripBar"
import { useBlockKeys } from "./useBlockKeys"

interface Props {
  song: Song
  controller: TimelineController
  /** Ohne Wiedergabe gibt es keinen Abspielstrich, das Lineal zeigt dann nur an. */
  player: TimelinePlayer | null
}

const samePlayer = (a: TimelinePlayer | null, b: TimelinePlayer | null) => a === b || (a !== null && b !== null
  && a.state === b.state && a.loop === b.loop && a.position === b.position && a.seek === b.seek && a.setLoop === b.setLoop)

const percent = (tempo: number, language: string) => `${(tempo * 100).toLocaleString(language, { maximumFractionDigits: 1 })} %`
/** Ein Finger, der weniger weit wandert, tippt. */
const TAP_PX = 8
const held = (e: PointerEvent) => ({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })
const line = "pointer-events-none absolute left-0 top-0 h-full"
const focus = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"

/** Zeitachse: Taktlineal, Abschnitte und Blöcke. Regler, Titel und Klänge zeichnen hier nichts neu. */
export const Timeline = memo(function Timeline({ song, controller, player }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const folds = useFolds((s) => s.ids)
  const own = useMemo(() => buildScene(song, folds), [song, folds])
  const ghosts = useGhosts(song, own)
  // Ein Vorschlag darf hinter dem Songende stehen. Dieselbe Szene bleibt dieselbe, sonst bräche jedes Laden der Liste das Ziehen ab.
  const end = Math.max(own.end, barEnd(own.bars, ghosts.end))
  const scene = useMemo(() => (end > own.end ? { ...own, end } : own), [own, end])
  const root = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLCanvasElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const lanes = useRef<HTMLCanvasElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const barContent = useRef<HTMLDivElement>(null)
  const headCursor = useRef<HTMLDivElement>(null)
  const laneCursor = useRef<HTMLDivElement>(null)
  const stripCursor = useRef<HTMLDivElement>(null)
  const recording = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; from: number } | null>(null)
  const { blocks } = controller
  const [menu, setMenu] = useState<MenuPlace | null>(null)
  const closeMenu = useCallback(() => {
    setMenu(null)
    box.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => controller.setScene(scene), [controller, scene])
  useEffect(() => controller.setGhosts(ghosts, showProposal), [controller, ghosts])
  useEffect(() => useSelection.subscribe(() => controller.invalidate()), [controller])
  useBlockKeys(controller)
  const projectId = useStudio((s) => s.projectId)
  const sources = useMemo(() => clipSources(song), [song])
  // Nach dem Start der Wiedergabe noch einmal: Sie versucht fehlende Dateien neu.
  const playing = player?.state
  useEffect(() => loadWaves(projectId, sources), [projectId, sources, playing])
  useEffect(() => {
    const show = () => controller.setLook({ wave: clipWave, text: (state) => t(`clip_wave_${state}`), tempo: (tempo) => percent(tempo, i18n.language) })
    show()
    return watchWaves(show)
  }, [controller, t, i18n.language])
  useEffect(() => controller.setPlayer(player), [controller, player])
  useEffect(() => controller.attach({
    head: head.current!, ruler: ruler.current!, box: box.current!, lanes: lanes.current!,
    bar: bar.current!, barContent: barContent.current!, cursors: [headCursor.current!, laneCursor.current!, stripCursor.current!], recording: recording.current!,
  }), [controller])
  useEffect(() => controller.setSpeak((b, beat) => t("timeline_at", { bar: b, beat })), [controller, t])

  // React meldet das Mausrad passiv an, dann ließe sich der Zoom der ganzen Seite nicht verhindern.
  useEffect(() => {
    const el = root.current!
    const wheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? controller.view.width : 1
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const dy = Math.max(-60, Math.min(60, e.deltaY * unit))
        controller.zoom(Math.exp(-dy * 0.005), e.clientX - el.getBoundingClientRect().left)
        return
      }
      const sideways = e.shiftKey ? e.deltaX || e.deltaY : e.deltaX
      if (!sideways || (!e.shiftKey && Math.abs(e.deltaY) >= Math.abs(sideways))) return
      e.preventDefault()
      controller.scrollBy(sideways * unit)
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  }, [controller])

  const at = (e: PointerEvent) => e.clientX - e.currentTarget.getBoundingClientRect().left

  function openMenu(e: MouseEvent) {
    const r = e.currentTarget.getBoundingClientRect()
    // Menü-Taste oder Umschalt+F10: Es gibt keine Stelle, es gilt die Auswahl
    const byKey = byMenuKey(e)
    if (!byKey) blocks.pick(e.clientX - r.left, e.clientY - r.top)
    if (selected().size === 0 && !getClip() && getAudio().length === 0) return
    e.preventDefault()
    setMenu({ x: byKey ? r.left + 20 : e.clientX, y: byKey ? Math.max(0, r.top) + 20 : e.clientY, tick: controller.splitTick() })
  }

  const below = (e: PointerEvent) => e.clientY - e.currentTarget.getBoundingClientRect().top

  function keys(e: KeyboardEvent) {
    if (e.key === "Escape") controller.rulerCancel()
    // Schon vergeben: Entf löscht ausgewählte Blöcke, erst ohne Auswahl den Loop
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
    const onRuler = e.target === ruler.current
    if (e.key === "+" || e.key === "=") controller.zoom(ZOOM_STEP)
    else if (e.key === "-") controller.zoom(1 / ZOOM_STEP)
    else if (e.key === "0") controller.fit()
    else if (!onRuler) return
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") controller.step(1, e.shiftKey)
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") controller.step(-1, e.shiftKey)
    else if (e.key === "PageUp") controller.step(1, true)
    else if (e.key === "PageDown") controller.step(-1, true)
    else if (e.key === "Home") controller.jump("start")
    else if (e.key === "End") controller.jump("end")
    else if (e.key === "Delete") controller.clearLoop()
    else return
    e.preventDefault()
  }

  const bars = barBeat(scene.bars, scene.end - 1).bar
  const names = scene.sections.slice(0, 50).map((s) => s.name || t(`kind_${s.kind}`)).join(", ")
  const about = t("timeline_about", { tracks: song.tracks.length, bars })
  return (
    <div ref={root} role="group" aria-label={t("overview")} data-timeline onKeyDown={keys} className="relative flex min-w-0 flex-col">
      <div className="sticky top-0 z-[2] shrink-0"><StripBar controller={controller} cursor={stripCursor} /><div className="relative overflow-hidden" style={{ height: HEAD_HEIGHT }}>
        <canvas ref={head} aria-hidden className="block" />
        <div ref={headCursor} aria-hidden className={line} style={{ visibility: "hidden" }}>
          <div className="absolute -left-[5px] h-0 w-0 border-x-[5px] border-t-[8px] border-x-transparent border-t-white" />
          <div className="absolute -left-px h-full w-0.5 bg-white" />
        </div>
        <div
          ref={ruler} role="slider" tabIndex={0} aria-label={t("timeline_ruler")} aria-valuemin={1} aria-valuemax={bars} aria-valuenow={1}
          aria-disabled={!player} title={player ? t("timeline_ruler_hint") : undefined} style={{ height: RULER_HEIGHT }}
          className={`absolute inset-x-0 top-0 touch-none ${focus} ${player ? "cursor-pointer" : ""}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            controller.rulerDown(at(e), e.altKey)
          }}
          onPointerMove={(e) => controller.rulerMove(at(e), e.altKey)}
          onPointerUp={() => controller.rulerUp()}
          onPointerCancel={() => controller.rulerCancel()}
        />
        <SectionBar controller={controller} />
      </div></div>
      <div
        ref={box} role="application" tabIndex={0} aria-label={t("blocks")} title={t("blocks_hint")} className={`relative min-w-0 flex-1 touch-pan-y overflow-hidden ${focus}`} style={{ minHeight: (scene.lanes.length + ghosts.rows) * ROW_PITCH - ROW_GAP }}
        onPointerDown={(e) => {
          if (e.pointerType === "touch") touch.current = { x: e.clientX, from: e.clientX }
          else if (e.button === 0) {
            e.currentTarget.setPointerCapture(e.pointerId)
            blocks.down(at(e), below(e), held(e))
          }
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== "touch") return blocks.move(at(e), below(e), held(e))
          if (!touch.current) return
          controller.scrollBy(touch.current.x - e.clientX)
          touch.current.x = e.clientX
        }}
        onPointerUp={(e) => {
          if (e.pointerType !== "touch") {
            if (e.button === 0) blocks.up()
            return
          }
          // Der Finger rollt, ein Tippen wählt aus
          if (touch.current && Math.abs(e.clientX - touch.current.from) < TAP_PX) {
            blocks.down(at(e), below(e), held(e))
            blocks.up()
          }
          touch.current = null
        }}
        onPointerCancel={() => { touch.current = null; blocks.cancel() }}
        onDoubleClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) blocks.double(e.clientX - r.left, e.clientY - r.top)
        }}
        onContextMenu={openMenu}
      >
        <canvas ref={lanes} role="img" aria-label={names ? `${about} ${t("timeline_sections", { names })}` : about} className="absolute left-0 top-0 block" />
        <div ref={recording} data-recording-area aria-hidden className="pointer-events-none absolute rounded-[3px] border border-rose-400 bg-rose-500/35" style={{ visibility: "hidden" }} />
        <div ref={laneCursor} aria-hidden className={line} style={{ visibility: "hidden" }}>
          <div className="absolute -left-px h-full w-0.5 bg-white/80" />
        </div>
      </div>
      <div
        ref={bar} tabIndex={0} role="group" aria-label={t("timeline_scroll")} style={{ height: BAR_HEIGHT }}
        className={`sticky bottom-0 z-[2] shrink-0 overflow-x-scroll overflow-y-hidden bg-[rgb(var(--hh-s-tief,13_20_32))] ${focus}`}
      >
        <div ref={barContent} className="h-px" />
      </div>
      {menu && <BlockMenu place={menu} onClose={closeMenu} />}
    </div>
  )
}, (a, b) => a.controller === b.controller && samePlayer(a.player, b.player) && sameScene(a.song, b.song))
