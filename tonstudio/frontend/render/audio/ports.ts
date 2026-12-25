// Aus- und Eingänge eines Knotens und die Uhr, nach der alle rechnen.
import { Bus, channelsFor, mixInto } from "./channels"
import type { AudioNode } from "./node"
import type { AudioParam } from "./param"

/** Uhr des Renders. Sie steht während eines Blocks still. */
export interface RenderClock {
  readonly sampleRate: number
  readonly currentTime: number
  /** Erster Abtastwert des Blocks */
  readonly currentFrame: number
}

export class Output {
  readonly node: AudioNode
  /** Klang des zuletzt gerechneten Blocks */
  readonly bus = new Bus(1)
  readonly targets = new Set<Input | AudioParam>()

  constructor(node: AudioNode) {
    this.node = node
  }
}

export class Input {
  readonly node: AudioNode
  readonly sources = new Set<Output>()
  private readonly sum = new Bus(1)

  constructor(node: AudioNode) {
    this.node = node
  }

  /** Klang dieses Eingangs im jetzigen Block. Nur lesen: Oft ist es der Ausgang des Knotens davor. */
  pull(): Bus {
    const { sources, sum, node } = this
    // Erst alle rechnen, dann mischen: In einer Schleife kann sich ein Ausgang dabei noch ändern.
    for (const s of sources) s.node.pull()
    let connected = 1
    for (const { bus } of sources) connected = Math.max(connected, bus.data.length)
    const channels = channelsFor(node.channelCountMode, node.channelCount, connected)
    if (sources.size === 1) for (const { bus } of sources) if (bus.data.length === channels) return bus
    sum.quiet(channels)
    for (const { bus } of sources) mixInto(sum, bus, node.channelInterpretation)
    return sum
  }
}
