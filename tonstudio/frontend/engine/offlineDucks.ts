// Seitenketten im Render, mit derselben Kurve und demselben Pegelfolger wie live.
import type { FlatEvent } from "../core/flatten"
import type { Channel } from "../edit/effects"
import type { Song } from "../types"
import { Envelope, triggersOf } from "./duck"
import { EffectChain } from "./effectChain"
import { Follower } from "./follower"
import { clipPieces } from "./loopPieces"
import { activeChains } from "./sidechain"

interface Range {
  /** Songstelle am Anfang des Renders und seine Dauer, in Sekunden */
  from: number
  length: number
}

/** Vor `startRendering` aufrufen. `events` beginnen bei `from`. */
export function planDucks(
  ctx: BaseAudioContext, song: Song, events: ReadonlyMap<string, readonly FlatEvent[]>, duck: (channel: Channel) => AudioParam | null,
  buffer: (source: string) => AudioBuffer | undefined, { from, length }: Range,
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
    // Der Render kennt noch keine Audiospuren. Hier spielt der Auslöser nur für den Pegelfolger, hören kann man ihn nicht.
    const tap = new GainNode(ctx)
    const effects = new EffectChain(ctx, tap, source.effects)
    for (const { at, buffer: sound, offset, length: seconds, gain = 1 } of clipPieces(source.clips, buffer)) {
      const [start, late] = [Math.max(0, at - from), Math.max(0, from - at)]
      if (start >= length || late >= seconds) continue
      const player = new AudioBufferSourceNode(ctx, { buffer: sound })
      player.connect(new GainNode(ctx, { gain })).connect(effects.input)
      player.start(start, offset + late, seconds - late)
    }
    new Follower(ctx, tap, param, chain)
  }
}
