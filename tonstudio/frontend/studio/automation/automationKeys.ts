// Tasten im Reiter „Automation“. Sie gelten, solange der Fokus dort oder auf seinen Werkzeugen liegt. Die Blöcke der
// Zeitachse bleiben dann unberührt (useBlockKeys.ts).
import type { KeyboardEvent } from "react"
import { grab } from "../history"
import { position } from "../player"
import { ZOOM_STEP, type TimelineController } from "../timeline/controller"
import { stepTick } from "../timeline/grid"
import { tickToX } from "../timeline/view"
import { chooseNeighbour, chosenAt, curveAt, deleteChosen, holdPoints, nudgeTime, nudgeValue, putOnCurve, type CurveSpot } from "./automationActions"
import { choosePoints, CURVE_TOOLS, pickTool } from "./automationStore"
import type { CurveTool } from "./curveTool"

const isTaken = (target: EventTarget) => target instanceof Element && target.closest("input, textarea, select, [role=menu]") !== null
const BIG = 10

/** Holt eine Stelle ins Bild, wenn sie außerhalb liegt. */
export function reveal(controller: TimelineController, tick: number): void {
  const { view } = controller
  const x = tickToX(view, tick)
  if (x < 0 || x > view.width) controller.scrollBy(x - view.width / 2)
}

/** `knob`: Stellung des Reglers. `onArea`: Der Fokus liegt auf der Zeichenfläche und nicht auf einem Knopf. */
export function automationKeys(e: KeyboardEvent, controller: TimelineController, tool: CurveTool, spot: CurveSpot, knob: number, onArea: boolean): void {
  const pressed = e.type === "keydown"
  if (tool.active) {
    if (pressed && e.key === "Escape") tool.cancel()
    else tool.hold({ ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })
    e.preventDefault()          // Alt öffnet sonst das Browsermenü
    e.stopPropagation()         // Strg+Z oder Leertaste nicht mitten im Zug
    return
  }
  if (!pressed || e.defaultPrevented || e.altKey || isTaken(e.target)) return
  const ctrl = e.ctrlKey || e.metaKey
  if (!(ctrl ? withCtrl(e, spot) : plain(e, controller, spot, knob, onArea))) return
  e.preventDefault()
  const chosen = chosenAt(spot)
  if (chosen.length > 0 && e.key.startsWith("Arrow")) reveal(controller, chosen[e.key === "ArrowRight" ? chosen.length - 1 : 0].tick)
}

/** `false`: Die Taste gehört uns nicht. */
function withCtrl(e: KeyboardEvent, spot: CurveSpot): boolean {
  if (e.shiftKey) return false
  if (e.key.toLowerCase() === "a") choosePoints(curveAt(spot)?.points.map((p) => p.tick) ?? [])
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    grab()
    nudgeTime(spot, (tick) => tick + (e.key === "ArrowRight" ? 1 : -1))
  } else return false
  return true
}

function plain(e: KeyboardEvent, c: TimelineController, spot: CurveSpot, knob: number, onArea: boolean): boolean {
  const any = chosenAt(spot).length > 0
  const sideways = { ArrowRight: 1, ArrowLeft: -1 }[e.key] as 1 | -1 | undefined
  const upwards = { ArrowUp: 1, ArrowDown: -1, PageUp: BIG, PageDown: -BIG }[e.key]
  if (sideways) {
    if (!any || e.shiftKey) chooseNeighbour(spot, sideways, position())
    else {
      grab()
      nudgeTime(spot, (tick) => {
        const { scene } = c
        if (!scene) return null
        const { step } = c.snapAt(tick)
        // „wie sichtbar“ springt von Linie zu Linie, ein festes Raster um seinen Abstand
        const next = c.getSnap() === "auto" ? stepTick(scene.bars, tick, c.view.scale, sideways) : c.snapAt(tick + sideways * step).tick
        return next === tick || next < 0 || next > scene.end ? null : Math.round(next)
      })
    }
  } else if (upwards) {
    grab()
    nudgeValue(spot, upwards, e.shiftKey)
  } else if (e.key === "Home" || e.key === "End") {
    const points = curveAt(spot)?.points
    const point = e.key === "Home" ? points?.[0] : points?.at(-1)
    if (point) {
      choosePoints([point.tick])
      reveal(c, point.tick)
    }
  } else if (e.key === "Delete" || e.key === "Backspace") {
    if (!e.repeat) deleteChosen(spot)
  } else if (e.key === "Escape") choosePoints([])
  else if (e.key === "Enter") {
    if (!onArea) return false
    if (!e.repeat) putOnCurve(spot, c.splitTick(), knob)
  } else if (e.key.toLowerCase() === "h") {
    if (!e.repeat) holdPoints(spot, chosenAt(spot).map((p) => p.tick))
  } else if (CURVE_TOOLS[Number(e.key) - 1]) pickTool(CURVE_TOOLS[Number(e.key) - 1])
  else if (e.key === "+" || e.key === "=") c.zoom(ZOOM_STEP)
  else if (e.key === "-") c.zoom(1 / ZOOM_STEP)
  else if (e.key === "0") c.fit()
  else return false
  return true
}
