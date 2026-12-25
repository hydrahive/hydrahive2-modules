// Kanäle einer Verbindung und die Regeln, nach denen mono und stereo ineinander übergehen (Web-Audio-Norm, „Channel up-mixing and
// down-mixing“). Mehr als zwei Kanäle gibt es nur `discrete`, etwa hinter einem ChannelMergerNode.
import { BLOCK } from "./timeline"

export type CountMode = "max" | "clamped-max" | "explicit"
export type Interpretation = "speakers" | "discrete"

/** Ein Block Klang, ein Feld je Kanal. `silent`: Alle Werte sind 0, wer will, spart sich das Rechnen. */
export class Bus {
  data: Float32Array<ArrayBuffer>[] = []
  silent = true
  private readonly pool: Float32Array<ArrayBuffer>[] = []

  constructor(channels = 1) {
    this.size(channels)
  }

  private size(channels: number): void {
    if (this.data.length === channels) return
    this.data = Array.from({ length: channels }, (_, i) => (this.pool[i] ??= new Float32Array(BLOCK)))
    // Was vorher schon benutzt wurde, kann noch alte Werte enthalten.
    for (const side of this.data) side.fill(0)
  }

  /** Zum Beschreiben. Der alte Inhalt steht noch darin, wenn die Zahl der Kanäle gleich bleibt. */
  open(channels: number): Float32Array<ArrayBuffer>[] {
    this.size(channels)
    this.silent = false
    return this.data
  }

  quiet(channels: number): void {
    this.size(channels)
    if (!this.silent) for (const side of this.data) side.fill(0)
    this.silent = true
  }
}

/** Mit so vielen Kanälen rechnet ein Eingang. `connected`: die meisten, die eine Verbindung mitbringt, mindestens 1 */
export function channelsFor(mode: CountMode, own: number, connected: number): number {
  if (mode === "explicit") return own
  return mode === "clamped-max" ? Math.min(own, connected) : connected
}

/** Zählt `from` zu `to` dazu und passt dabei die Zahl der Kanäle an. */
export function mixInto(to: Bus, from: Bus, how: Interpretation): void {
  if (from.silent) return
  const [a, b] = [from.data, to.open(to.data.length)]
  if (a.length === b.length || how === "discrete") {
    for (let c = 0; c < Math.min(a.length, b.length); c++) add(b[c], a[c])
  } else if (a.length === 1 && b.length === 2) {
    add(b[0], a[0])
    add(b[1], a[0])
  } else if (a.length === 2 && b.length === 1) {
    const [left, right] = a, out = b[0]
    for (let i = 0; i < BLOCK; i++) out[i] += 0.5 * (left[i] + right[i])
  } else throw new Error(`Von ${a.length} auf ${b.length} Kanäle kann der Render nicht umrechnen, nur zwischen mono und stereo`)
}

function add(to: Float32Array, from: Float32Array): void {
  for (let i = 0; i < BLOCK; i++) to[i] += from[i]
}
