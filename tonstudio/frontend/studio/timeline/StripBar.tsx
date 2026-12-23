import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type Ref } from "react"
import { useTranslation } from "react-i18next"
import { tempoIndex } from "../../core/time"
import { InlineName } from "../InlineName"
import { Menu, MenuItem, MenuLine, MenuTitle } from "../Menu"
import { changeTempo, deleteSpot, hasClips, isFixed, noChordAt, nudgeSpot, toggleRamp, writeSpot } from "../stripActions"
import { useStudio } from "../store"
import { pointAt, pointsOf, pointText, STRIPS, useStrips, type Spot, type StripKind, type Words } from "../strips"
import { ChordDialog } from "./ChordDialog"
import type { TimelineController } from "./controller"
import { barBeat, barStretches } from "./grid"
import { STRIP_HEIGHT, STRIPS_HEIGHT, stripTop } from "./layout"
import { tickToX } from "./view"

const FIELD_PX = 110
const MAX_TEXT = 40

/** Neuer Eintrag an der Abspielstelle, auf dem Raster. Steht dort schon einer, wird er geändert. */
export const addAtCursor = (controller: TimelineController, kind: StripKind): void =>
  useStrips.setState({ editing: { kind, tick: controller.snapAt(controller.splitTick()).tick } })

/**
 * Leisten für Akkorde, Tempo und Takt über dem Taktlineal. Gezeichnet wird auf einem Canvas, darüber liegt je Leiste eine
 * Fläche für Maus und Tasten. Immer da, eingeklappt ohne Höhe: So behält der Abspielstrich sein Element.
 */
export function StripBar({ controller, cursor }: { controller: TimelineController; cursor: Ref<HTMLDivElement> }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { strips } = controller
  const { open, selected, editing, menu, detecting } = useStrips()
  const song = useStudio((s) => s.song)
  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const words: Words = { language: i18n.language, noChord: t("chord_none") }
  const focusStrip = (kind: StripKind) => root.current?.querySelector<HTMLElement>(`[data-strip=${kind}]`)?.focus({ preventScroll: true })

  useLayoutEffect(() => {
    strips.canvas = open ? canvas.current : null
    strips.words = { language: i18n.language, noChord: t("chord_none") }
    controller.invalidate()
    return () => { strips.canvas = null }
  }, [controller, strips, open, i18n.language, t])
  useEffect(() => controller.invalidate(), [controller, selected])

  const at = (e: MouseEvent) => e.clientX - e.currentTarget.getBoundingClientRect().left
  const closeMenu = useCallback(() => {
    const kind = useStrips.getState().menu?.kind
    useStrips.setState({ menu: null })
    if (kind) focusStrip(kind)
  }, [])

  function openMenu(e: MouseEvent, kind: StripKind) {
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    // Menü-Taste oder Umschalt+F10: Es gibt keine Stelle, es gilt der ausgewählte Eintrag oder die Abspielstelle.
    // Chromium meldet sie mit Knopf −1 und der Zeigerart „mouse“, andere Browser ohne Zeigerart.
    const { pointerType } = e.nativeEvent as globalThis.PointerEvent
    const byKeys = pointerType !== "touch" && (e.button < 0 || (e.button !== 2 && !pointerType))
    const own = selected?.kind === kind && song && pointAt(song, selected) ? selected : null
    const spot = byKeys ? own : strips.hit(kind, at(e))
    const tick = spot?.tick ?? (byKeys ? controller.snapAt(controller.splitTick()).tick : strips.tickAt(at(e)))
    useStrips.setState({ selected: spot, menu: { kind, tick, point: spot !== null, place: { x: byKeys ? r.left + 20 : e.clientX, y: byKeys ? r.bottom : e.clientY + 8 } } })
  }

  /** Wählt aus und holt den Eintrag ins Bild. */
  function choose(kind: StripKind, tick: number) {
    useStrips.setState({ selected: { kind, tick } })
    const x = tickToX(controller.view, tick)
    if (x < 0 || x > controller.view.width - 20) controller.scrollBy(x - controller.view.width / 2)
  }

  function keys(e: KeyboardEvent, kind: StripKind) {
    const { key, shiftKey, repeat } = e
    if (!song || e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return
    const list = pointsOf(controller.scene?.points ?? song, kind)
    const own = selected?.kind === kind && pointAt(song, selected) ? selected : null
    const direction = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0
    const up = key === "ArrowUp" ? 1 : key === "ArrowDown" ? -1 : 0
    if (direction !== 0 && shiftKey) {
      if (own) nudgeSpot(own, direction, (tick) => {
        const { step } = controller.snapAt(tick)
        const next = controller.snapAt(tick + direction * step).tick
        return tick + direction * step < 0 ? -1 : next === tick ? tick + direction * step : next
      }, repeat)
    } else if (direction !== 0) {
      const from = own?.tick ?? controller.splitTick()
      const next = direction > 0 ? list.find((p) => p.tick > from) : list.findLast((p) => p.tick < from)
      if (next) choose(kind, next.tick)
      else if (!own && list.length > 0) choose(kind, (direction > 0 ? list[list.length - 1] : list[0]).tick)
    } else if (key === "Home" && list.length > 0) choose(kind, list[0].tick)
    else if (key === "End" && list.length > 0) choose(kind, list[list.length - 1].tick)
    else if (up !== 0 && kind === "tempo" && own) changeTempo(own.tick, up * (shiftKey ? 10 : 1), repeat)
    else if (key === "Insert" || (key === "Enter" && !own)) addAtCursor(controller, kind)
    else if ((key === "Enter" || key === "F2") && own) useStrips.setState({ editing: own })
    else if ((key === "Delete" || key === "Backspace") && own) deleteSpot(own)
    else if (key.toLowerCase() === "r" && kind === "tempo" && own) { if (!repeat) toggleRamp(own.tick) }
    else if (key === "Escape" && own) useStrips.setState({ selected: null })
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const chosen = song && selected && pointAt(song, selected)
  const place = (tick: number) => {
    const { bar, beat } = barBeat(barStretches(song!.signature_map), tick)
    return t("timeline_at", { bar, beat })
  }
  return (
    <div ref={root} className="relative overflow-hidden" style={{ height: open ? STRIPS_HEIGHT : 0 }}>
      {open && <canvas ref={canvas} aria-hidden className="block" />}
      {open && STRIPS.map((kind) => (
        <div
          key={kind} data-strip={kind} data-grip role="application" tabIndex={0} aria-label={t(`strip_${kind}`)} title={t(`strip_hint_${kind}`)}
          className="absolute inset-x-0 touch-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"
          style={{ top: stripTop(kind), height: STRIP_HEIGHT[kind] }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            strips.down(kind, at(e))
          }}
          onPointerMove={(e) => {
            if (e.buttons === 0) {
              const spot = strips.hit(kind, at(e))
              e.currentTarget.style.cursor = !spot ? "" : isFixed(spot) ? "pointer" : "ew-resize"
            }
            strips.move(at(e), e.altKey)
          }}
          onPointerUp={() => strips.up()} onPointerCancel={() => strips.cancel()}
          onDoubleClick={(e) => useStrips.setState({ editing: strips.hit(kind, at(e)) ?? { kind, tick: strips.tickAt(at(e), e.altKey) } })}
          onContextMenu={(e) => openMenu(e, kind)} onKeyDown={(e) => keys(e, kind)}
        />
      ))}
      <span aria-live="polite" className="sr-only">
        {open && chosen && `${place(chosen.tick)}: ${pointText(chosen, words)}${"ramp" in chosen && chosen.ramp ? `, ${t("tempo_ramp")}` : ""}`}
      </span>
      {open && song && editing && field(editing)}
      {song && menu && stripMenu()}
      {song && detecting && <ChordDialog onClose={() => { useStrips.setState({ detecting: false }); focusStrip("chords") }} />}
      <div ref={cursor} aria-hidden className="pointer-events-none absolute left-0 top-0 h-full" style={{ visibility: "hidden" }}>
        <div className="absolute -left-px h-full w-0.5 bg-white/80" />
      </div>
    </div>
  )

  // Keine eigenen Komponenten: Sie entstünden bei jedem Zeichnen neu, und das Feld verlöre, was gerade getippt wird.
  function field(spot: Spot) {
    const old = pointAt(song!, spot)
    // Ein neuer Wechsel beginnt mit dem, was dort gilt. Ein neuer Akkord beginnt leer.
    const here = old ?? (spot.kind === "chords" ? undefined : pointsOf(song!, spot.kind).findLast((p) => p.tick <= spot.tick))
    const left = Math.max(0, Math.min(tickToX(controller.view, spot.tick), controller.view.width - FIELD_PX))
    return (
      <div key={`${spot.kind} ${spot.tick}`} className="absolute z-[1] flex" style={{ top: stripTop(spot.kind), height: STRIP_HEIGHT[spot.kind], left, width: FIELD_PX }}>
        <InlineName
          value={here ? pointText(here, words) : ""} label={t(`strip_edit_${spot.kind}`)} maxLength={MAX_TEXT} className="h-full w-full"
          onDone={(text) => {
            useStrips.setState({ editing: null })
            if (text !== null) writeSpot(spot, text, words)
            // Wer woanders hingeklickt hat, behält dort den Fokus.
            setTimeout(() => { if (document.activeElement === document.body) focusStrip(spot.kind) })
          }}
        />
      </div>
    )
  }

  function stripMenu() {
    const { kind, tick, point, place: where } = menu!
    const spot = { kind, tick }
    const old = pointAt(song!, spot)
    const index = tempoIndex(song!.tempo_map, tick)
    const from = song!.tempo_map[index]
    return (
      <Menu place={where} label={t(`strip_${kind}`)} onClose={closeMenu}>
        <MenuTitle>{place(tick)}{old ? `: ${pointText(old, words)}` : ""}</MenuTitle>
        <MenuItem shortcut={point ? t("strip_key_edit") : undefined} onPick={() => useStrips.setState({ editing: spot })}>{point ? t("strip_edit") : t(`strip_add_${kind}`)}</MenuItem>
        {kind === "chords" && <MenuItem disabled={old !== undefined && pointText(old, words) === words.noChord} onPick={() => noChordAt(tick)}>{t("chord_none_here")}</MenuItem>}
        {kind === "tempo" && from && (
          <MenuItem disabled={index === song!.tempo_map.length - 1} shortcut="R" onPick={() => toggleRamp(from.tick)}>{from.ramp ? t("ramp_off") : t("ramp_on")}</MenuItem>
        )}
        {point && <MenuItem danger disabled={isFixed(spot)} shortcut={t("strip_key_delete")} onPick={() => deleteSpot(spot)}>{t("strip_delete")}</MenuItem>}
        {kind === "chords" && <><MenuLine /><MenuItem onPick={() => useStrips.setState({ detecting: true })}>{t("chords_detect")}</MenuItem></>}
        {kind === "tempo" && hasClips(song!) && <><MenuLine /><MenuTitle>{t("tempo_clips")}</MenuTitle></>}
      </Menu>
    )
  }
}
