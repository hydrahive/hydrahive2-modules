// Verteilt Spuren auf Synth-Instanzen und MIDI-Kanäle (alles nullbasiert). Reine Funktion.
import { EngineError } from "./errors"

export const CHANNELS = 16
export const MAX_INSTANCES = 4
const DRUM_CHANNEL = 9

export interface ChannelSlot {
  instance: number
  channel: number
  drums: boolean
}

const others = Array.from({ length: CHANNELS }, (_, c) => c).filter((c) => c !== DRUM_CHANNEL)
/** Reihenfolge beim Suchen: Schlagzeug zuerst auf Kanal 9, Melodien dorthin nur, wenn sonst nichts frei ist. */
const ORDER = { drums: [DRUM_CHANNEL, ...others], melody: [...others, DRUM_CHANNEL] }

/**
 * Jede Spur bekommt einen eigenen Kanal. Mit `previous` (letztes Ergebnis) behält jede bekannte Spur ihren Platz,
 * damit beim Hinzufügen, Löschen oder Umsortieren keine klingende Spur den Kanal wechselt.
 */
export function assignChannels(
  tracks: readonly { id: string; drums: boolean }[],
  previous?: ReadonlyMap<string, ChannelSlot>,
): Map<string, ChannelSlot> {
  if (tracks.length > CHANNELS * MAX_INSTANCES) throw new EngineError("too_many_tracks")
  const taken = new Set<string>()
  const found = new Map<string, ChannelSlot>()
  const take = (id: string, slot: ChannelSlot) => {
    taken.add(`${slot.instance}:${slot.channel}`)
    found.set(id, slot)
  }
  for (const t of tracks) {
    const old = previous?.get(t.id)
    if (old) take(t.id, { ...old, drums: t.drums })
  }
  const fresh = tracks.filter((t) => !found.has(t.id))
  for (const t of [...fresh.filter((f) => f.drums), ...fresh.filter((f) => !f.drums)]) {
    take(t.id, firstFree(taken, t.drums))
  }
  return found
}

function firstFree(taken: ReadonlySet<string>, drums: boolean): ChannelSlot {
  for (let instance = 0; instance < MAX_INSTANCES; instance++) {
    for (const channel of drums ? ORDER.drums : ORDER.melody) {
      if (!taken.has(`${instance}:${channel}`)) return { instance, channel, drums }
    }
  }
  throw new EngineError("too_many_tracks")
}
