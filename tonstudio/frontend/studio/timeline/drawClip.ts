// Zeichnet einen Audio-Clip: Wellenform so laut, wie sie klingt, Blenden als Linie mit Griff, und einen Satz, solange die Datei fehlt.
import type { TempoClock } from "../../core/time"
import { clipEnd, sourceAt } from "../../edit/clipTime"
import { fadeAt } from "../../engine/fades"
import { dbToGain } from "../../engine/strip"
import { peakBetween } from "../beat/waveData"
import type { WaveState } from "./clipWaves"
import type { Block } from "./scene"
import { tickToX, xToTick, type View } from "./view"

export interface ClipLook {
  wave: (source: string) => WaveState
  text: (state: "loading" | "missing" | "large") => string
  /** Eigenes Tempo eines Clips, etwa „83,3 %“ */
  tempo: (tempo: number) => string
}
/** Schmaler hat ein Block keine Ränder und keine Griffe. */
export const MIN_EDGES_PX = 24
/** Griff der Blenden: halbe Breite beim Zeichnen */
const HANDLE_PX = 3
/** Dazwischen ist das Tempo so gut wie gleich, auch auf einer Rampe. */
const STRIDE_PX = 32

/** Wo der Griff einer Blende steht, immer innerhalb des Clips */
export function handleX(view: View, block: Block, side: "fadeIn" | "fadeOut"): number {
  const [left, right] = [tickToX(view, block.start), tickToX(view, block.end)]
  return Math.min(right - HANDLE_PX - 1, Math.max(left + HANDLE_PX, tickToX(view, block.clip![side])))
}

export function drawClip(
  ctx: CanvasRenderingContext2D, view: View, clock: TempoClock, block: Block, { wave, text }: ClipLook, box: { top: number; height: number; row: number }, color: string, light: string,
): void {
  const { clip } = block.clip!
  const found = wave(clip.source_rel)
  const [left, right] = [Math.max(0, tickToX(view, block.start)), Math.min(view.width, tickToX(view, block.end))]
  const middle = box.top + box.height / 2
  if (found.state !== "ready") {
    ctx.fillStyle = light
    if (right - left > 40) ctx.fillText(text(found.state), left + 5, middle, right - left - 10)
  } else {
    const end = clipEnd(clip)
    const fade = { from: clip.t_start, to: end, fadeIn: clip.fade_in, fadeOut: clip.fade_out }
    const faded = clip.fade_in > 0 || clip.fade_out > 0
    const gain = dbToGain(clip.gain_db)
    ctx.fillStyle = color
    for (let x = Math.floor(left); x < right; x += STRIDE_PX) {
      const from = clock.toSeconds(Math.max(0, xToTick(view, x)))
      const per = (clock.toSeconds(Math.max(0, xToTick(view, x + STRIDE_PX))) - from) / STRIDE_PX
      for (let i = 0; i < STRIDE_PX && x + i < right; i++) {
        const second = Math.max(clip.t_start, from + i * per), last = Math.min(end, from + (i + 1) * per)
        if (last <= second) continue
        const loud = peakBetween(found.wave, sourceAt(clip, second), sourceAt(clip, last)) * gain * (faded ? fadeAt(fade, (second + last) / 2) : 1)
        const half = Math.max(0.5, Math.min(1, loud) * (box.height / 2))
        ctx.fillRect(x + i, middle - half, 1, 2 * half)
      }
    }
  }
  const bottom = box.top + box.height
  ctx.strokeStyle = light
  ctx.lineWidth = 1.5
  ctx.beginPath()
  if (clip.fade_in > 0) { ctx.moveTo(tickToX(view, block.start), bottom); ctx.lineTo(tickToX(view, block.clip!.fadeIn), box.row + 1) }
  if (clip.fade_out > 0) { ctx.moveTo(tickToX(view, block.clip!.fadeOut), box.row + 1); ctx.lineTo(tickToX(view, block.end), bottom) }
  ctx.stroke()
  if (tickToX(view, block.end) - tickToX(view, block.start) < MIN_EDGES_PX) return
  ctx.fillStyle = light
  for (const side of ["fadeIn", "fadeOut"] as const) ctx.fillRect(handleX(view, block, side) - HANDLE_PX, box.row, 2 * HANDLE_PX, 2 * HANDLE_PX)
}
