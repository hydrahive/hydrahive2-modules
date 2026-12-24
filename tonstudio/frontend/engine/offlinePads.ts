// Mischt eigene Samples in einen Offline-Render, mit demselben Spieler wie live.
import type { FlatEvent } from "../core/flatten"
import type { PadPlayer } from "./padPlayer"

/** In solchen Stücken wird geplant. Tausende Klänge auf einmal machten das Rechnen sehr langsam. */
const CHUNK_S = 2
/** Der Render hält erst am nächsten Block an, bis dahin muss alles geplant sein. */
const SPARE_S = 0.1

/** Vor `startRendering` aufrufen. `from`: Songstelle in Sekunden am Anfang des Renders, `length`: seine Dauer, `end`: Songende, danach blenden lange Klänge aus */
export function planPads(ctx: OfflineAudioContext, player: PadPlayer, tracks: ReadonlyMap<string, readonly FlatEvent[]>, from: number, length: number, end?: number): void {
  const list = [...tracks].filter(([, events]) => events.some((e) => e.type === "hit"))
    .flatMap(([id, events]) => events.flatMap((e) => (e.type === "hit" || e.type === "event" ? [{ id, e, time: e.time - from }] : [])))
    .filter((x) => x.time < length).sort((a, b) => a.time - b.time)
  if (list.length === 0) return
  let next = 0
  const plan = (until: number) => {
    for (; next < list.length && list[next].time < until; next++) {
      const { id, e, time } = list[next]
      if (e.type === "hit") player.hit(id, e.pitch, e.velocity, time)
      else player.event(id, e.event, time)
    }
    // Der letzte Klang ist geplant. Mehrmals schadet nicht, ein früheres Ende bleibt.
    if (next === list.length && end !== undefined) player.finish(end - from)
  }
  // Nicht jeder Browser kann einen Render anhalten, dann eben alles auf einmal
  if (typeof ctx.suspend !== "function") return plan(Infinity)
  plan(CHUNK_S + SPARE_S)
  for (let at = CHUNK_S; at < length; at += CHUNK_S) {
    ctx.suspend(at).then(() => {
      plan(at + CHUNK_S + SPARE_S)
      return ctx.resume()
    }).catch(() => undefined)
  }
}
