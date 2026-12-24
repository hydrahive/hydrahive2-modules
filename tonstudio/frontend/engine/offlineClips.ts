// Audiospuren im Render, mit denselben Kanalzügen und demselben Spieler wie live.
import { tempoClock } from "../core/time"
import type { Song } from "../types"
import type { ClipTracks } from "./clipTracks"
import { FrozenPlayer } from "./frozenPlayer"
import type { SampleStore } from "./samples"
import { Timeline } from "./timeline"

/** In solchen Stücken wird geplant, wie bei den eigenen Samples. Tausende Clips auf einmal machten das Rechnen langsam. */
const CHUNK_S = 2
/** Zwei Halte zur selben Zeit lehnt der Browser ab, deshalb liegen diese zwischen denen aus offlinePads.ts und offlineCurves.ts. */
const FIRST_S = 0.5
/** Der Render hält erst am nächsten Block an, bis dahin muss alles geplant sein. */
const SPARE_S = 0.1

/** Vor `startRendering` aufrufen. `from`: Songstelle in Sekunden am Anfang des Renders, `length`: seine Dauer */
export function planClips(ctx: OfflineAudioContext, clips: ClipTracks, song: Song, samples: SampleStore | undefined, from: number, length: number): void {
  const sounds = clips.read(song, (source) => samples?.get(source), samples?.stretched(song))
  if (sounds.every((s) => s.pieces.length === 0)) return
  const player = new FrozenPlayer(ctx, clips)
  const line = new Timeline(0, from, tempoClock(song.tempo_map), null)
  player.set(sounds, 0)
  const plan = (until: number) => player.plan(line, Math.min(until, length))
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
