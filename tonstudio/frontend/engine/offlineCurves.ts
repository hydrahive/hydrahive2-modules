// Automations-Kurven im Render, mit demselben Verlauf und denselben Reglern wie live.
import { tempoClock } from "../core/time"
import type { AutomationOwner } from "../edit/automation"
import type { Song } from "../types"
import { curvedControls, CurveLane, type Locate } from "./curveLane"
import type { Strip } from "./strip"

/** In solchen Stücken wird geplant, wie bei den eigenen Samples. Zehntausende Einträge auf einmal machten das Rechnen langsam. */
const CHUNK_S = 2
/** Zwei Halte zur selben Zeit lehnt der Browser ab, deshalb liegen diese zwischen denen aus offlinePads.ts. */
const FIRST_S = 1
/** Der Render hält erst am nächsten Block an, bis dahin muss alles geplant sein. */
const SPARE_S = 0.1

export type StripOf = (owner: AutomationOwner) => Strip | null

/** Vor `startRendering` genau einmal aufrufen, sonst träfen sich die Halte. Mehrere `stripOf`: Jede Kurve wirkt auf alle Züge, die sie finden. `from`: Songstelle in Sekunden am Anfang des Renders, `length`: seine Dauer */
export function planCurves(ctx: OfflineAudioContext, song: Song, stripOf: StripOf | readonly StripOf[], from: number, length: number): void {
  const lanes = [stripOf].flat().flatMap((find) => curvedControls(song, find)).map((curved) => new CurveLane(curved))
  if (lanes.length === 0) return
  const clock = tempoClock(song.tempo_map)
  const locate: Locate = (time) => ({ tick: clock.toTicks(from + time), timeOf: (tick) => clock.toSeconds(tick) - from, until: Infinity })
  const plan = (until: number) => { for (const lane of lanes) lane.advance(Math.min(until, length), locate) }
  for (const lane of lanes) lane.take(locate, 0, 0, 0)
  // Nicht jeder Browser kann einen Render anhalten, dann eben alles auf einmal
  if (typeof ctx.suspend !== "function") return plan(Infinity)
  plan(FIRST_S + SPARE_S)
  for (let at = FIRST_S; at < length; at += CHUNK_S) {
    ctx.suspend(at).then(() => {
      plan(at + CHUNK_S + SPARE_S)
      return ctx.resume()
    }).catch(() => undefined)
  }
}
