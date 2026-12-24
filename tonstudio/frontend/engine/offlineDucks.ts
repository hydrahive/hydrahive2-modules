// Seitenketten im Render, mit derselben Kurve und demselben Pegelfolger wie live.
import type { FlatEvent } from "../core/flatten"
import type { Channel } from "../edit/effects"
import type { Song } from "../types"
import { Envelope, triggersOf } from "./duck"
import { Follower } from "./follower"
import { activeChains } from "./sidechain"

interface Range {
  /** Songstelle am Anfang des Renders und seine Dauer, in Sekunden */
  from: number
  length: number
}

/** Vor `startRendering` aufrufen. `events` beginnen bei `from`. `duck` und `tap` wie bei `DuckTargets`: Audiospuren lösen mit dem Klang ihres eigenen Kanalzugs aus. */
export function planDucks(
  ctx: BaseAudioContext, song: Song, events: ReadonlyMap<string, readonly FlatEvent[]>, duck: (channel: Channel) => AudioParam | null,
  tap: (trackId: string) => AudioNode | null, { from, length }: Range,
): void {
  for (const { channel, chain, source } of activeChains(song)) {
    const param = duck(channel)
    if (!param) continue
    if (source.kind === "midi") {
      const triggers = triggersOf(events.get(source.id) ?? [], chain.pitch, source.transpose, source.instrument.drums)
      const holds = triggers.map(({ time, end }) => ({ at: time - from, until: Math.max(end, time + chain.attack_ms / 1000) - from }))
      new Envelope(param, 0).advance(length, chain, holds)
      continue
    }
    const sound = tap(source.id)
    if (sound) new Follower(ctx, sound, param, chain)
  }
}
