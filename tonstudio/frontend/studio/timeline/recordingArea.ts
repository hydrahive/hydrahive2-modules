// Roter Bereich auf der Spur, solange das Mikrofon aufnimmt. Liegt als eigenes Element über der Zeichenfläche und wächst mit
// dem Abspielstrich: So wird für ein Bild nichts neu gezeichnet.
import { useRecorder } from "../record/recorderState"
import { ROW_HEIGHT, ROW_PITCH } from "./layout"
import type { Scene } from "./scene"
import { tickToX, type View } from "./view"

export class RecordingArea {
  /** Wo der laufende Durchlauf begann, `null`: Es wird nicht aufgenommen */
  private from: number | null = null
  private last = 0

  /** Nach jedem Bild des Abspielstrichs */
  place(el: HTMLElement | null, scene: Scene, view: View, tick: number): void {
    if (!el) return
    const { state, source, trackId, range } = useRecorder.getState()
    const row = state === "recording" && source === "mic" ? scene.lanes.findIndex((l) => l.id === trackId) : -1
    if (row < 0) {
      this.from = null
      el.style.visibility = "hidden"
      return
    }
    // Zurück geht es nur im Loop oder wenn jemand springt: Dann beginnt der Bereich neu.
    if (this.from === null || tick < this.last - 1) this.from = tick
    this.last = tick
    const from = Math.max(this.from, range?.from ?? 0), to = Math.min(tick, range?.to ?? Infinity)
    const left = Math.max(0, tickToX(view, from)), right = Math.min(view.width, tickToX(view, to))
    el.style.visibility = right > left ? "visible" : "hidden"
    el.style.top = `${row * ROW_PITCH}px`
    el.style.height = `${ROW_HEIGHT}px`
    el.style.left = `${left}px`
    el.style.width = `${Math.max(0, right - left)}px`
  }
}
