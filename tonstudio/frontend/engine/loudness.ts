// Lautheit nach ITU-R BS.1770-4 und EBU R128 in LUFS. Der Klang wird bewertet und in Schritte von 100 ms geteilt, alles
// Weitere rechnet `Loudness`: gleich für fertigen Klang und für die laufende Messung.

/** Schritte je Fenster: 400 ms und 3 s */
const [MOMENTARY, SHORT] = [4, 30]
/** Leiser zählt nie zur Gesamtlautheit */
const FLOOR = -70
/** So viel leiser als der Schnitt darf ein Stück sein, um noch zu zählen */
const GATE = 10
/** Fächer der Verteilung in LU: Auch nach Stunden bleibt der Speicher gleich groß. */
const BIN = 0.05
const BINS = Math.round((20 - FLOOR) / BIN)

const lufs = (power: number): number => (power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity)

/** Bewertungsfilter für eine Abtastrate: Anhebung der Höhen, dann Hochpass. Je Stufe b0, b1, b2, a1, a2 */
export function stages(sampleRate: number): number[][] {
  const shelf = () => {
    const k = Math.tan((Math.PI * 1681.974450955533) / sampleRate), q = 0.7071752369554196
    const high = 10 ** (3.999843853973347 / 20), mid = high ** 0.4996667741545416, a0 = 1 + k / q + k * k
    return [(high + (mid * k) / q + k * k) / a0, (2 * (k * k - high)) / a0, (high - (mid * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0]
  }
  const pass = () => {
    const k = Math.tan((Math.PI * 38.13547087602444) / sampleRate), q = 0.5003270373238773, a0 = 1 + k / q + k * k
    return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0]
  }
  return [shelf(), pass()]
}

export interface LoudnessValues {
  /** Die letzten 400 ms und 3 s, −∞ bei Stille */
  momentary: number
  short: number
  /** Gesamt seit dem Anfang, −∞ solange nichts laut genug war */
  integrated: number
}

export class Loudness {
  private recent: number[] = []
  private readonly counts = new Uint32Array(BINS)
  private readonly powers = new Float64Array(BINS)

  /** Mittlere Leistung der nächsten 100 ms, alle Kanäle zusammen */
  add(power: number): void {
    this.recent.push(power)
    if (this.recent.length > SHORT) this.recent.shift()
    if (this.recent.length < MOMENTARY) return
    const block = this.mean(MOMENTARY)
    const level = lufs(block)
    if (level < FLOOR) return
    const bin = Math.min(BINS - 1, Math.floor((level - FLOOR) / BIN))
    this.counts[bin]++
    this.powers[bin] += block
  }

  get values(): LoudnessValues {
    return { momentary: this.over(MOMENTARY), short: this.over(SHORT), integrated: this.integrated() }
  }

  /** Vor dem ersten vollen Fenster zählt, was schon da ist, als wäre es davor still gewesen. */
  private over(steps: number): number {
    return lufs(this.mean(steps))
  }

  private mean(steps: number): number {
    return this.recent.slice(-steps).reduce((a, b) => a + b, 0) / steps
  }

  private integrated(): number {
    const from = (first: number) => {
      let [power, count] = [0, 0]
      for (let i = first; i < BINS; i++) { power += this.powers[i]; count += this.counts[i] }
      return count > 0 ? lufs(power / count) : -Infinity
    }
    const all = from(0)
    return all === -Infinity ? all : from(Math.max(0, Math.floor((all - GATE - FLOOR) / BIN)))
  }
}

/** Misst fertigen Klang in beliebig langen Stücken: Wer dazwischen Luft lässt, hält die Seite bedienbar. */
export class LoudnessScan {
  readonly meter = new Loudness()
  private readonly filters: number[][]
  private readonly state: Float64Array[][]
  private readonly length: number
  private power = 0
  private count = 0

  constructor(channels: number, sampleRate: number) {
    this.filters = stages(sampleRate)
    this.state = Array.from({ length: channels }, () => this.filters.map(() => new Float64Array(2)))
    this.length = Math.round(sampleRate / 10)
  }

  /** Die Stücke schließen aneinander an. `each`: Werte nach jedem Schritt von 100 ms */
  push(sides: readonly Float32Array[], from: number, to: number, each?: (values: LoudnessValues) => void): void {
    for (let start = from; start < to;) {
      const end = Math.min(to, start + this.length - this.count)
      for (let side = 0; side < this.state.length; side++) this.power += this.weighted(sides[side], start, end, this.state[side])
      this.count += end - start
      start = end
      if (this.count < this.length) return
      this.meter.add(this.power / this.length)
      this.power = this.count = 0
      each?.(this.meter.values)
    }
  }

  /** Summe der Quadrate hinter beiden Filtern */
  private weighted(side: Float32Array, from: number, to: number, [y, z]: Float64Array[]): number {
    const [[a0, a1, a2, a3, a4], [b0, b1, b2, b3, b4]] = this.filters
    let [y0, y1] = y, [z0, z1] = z, sum = 0
    for (let i = from; i < to; i++) {
      const v = side[i]
      const u = a0 * v + y0
      y0 = a1 * v - a3 * u + y1
      y1 = a2 * v - a4 * u
      const w = b0 * u + z0
      z0 = b1 * u - b3 * w + z1
      z1 = b2 * u - b4 * w
      sum += w * w
    }
    y[0] = y0; y[1] = y1; z[0] = z0; z[1] = z1
    return sum
  }
}

/** Lautheit eines fertigen Klangs, je Kanal ein Feld. `each`: Werte nach jedem Schritt von 100 ms */
export function loudnessOf(sides: readonly Float32Array[], sampleRate: number, each?: (values: LoudnessValues) => void): LoudnessValues {
  const scan = new LoudnessScan(sides.length, sampleRate)
  scan.push(sides, 0, sides[0]?.length ?? 0, each)
  return scan.meter.values
}

export interface LoudnessStep extends LoudnessValues {
  /** Höchster Wert seit dem Anfang, 1 ist 0 dB */
  peak: number
}

/** Laufende Messung an einem Knoten, am besten am Ausgang des Motors: nach Summe und Limiter, ohne Klick. */
export class LoudnessMeter {
  private readonly source: AudioNode
  private readonly node: AudioWorkletNode
  private meter = new Loudness()
  private peak = 0
  /** Zählt die Neustarts */
  private run = 0

  /** Der Kontext braucht die eigenen Worklets, `createEngine` lädt sie. `onStep` kommt zehnmal je Sekunde. */
  constructor(ctx: BaseAudioContext, source: AudioNode, onStep: (step: LoudnessStep) => void) {
    this.source = source
    this.node = new AudioWorkletNode(ctx, "hh-loudness", { numberOfInputs: 1, numberOfOutputs: 1, processorOptions: { stages: stages(ctx.sampleRate) } })
    this.node.port.onmessage = ({ data: [power, peak, run] }: MessageEvent<[number, number, number]>) => {
      if (run !== this.run) return          // noch von vor dem Neustart
      this.meter.add(power)
      this.peak = Math.max(this.peak, peak)
      onStep({ ...this.meter.values, peak: this.peak })
    }
    // Der Ausgang bleibt stumm. Ohne Weg zum Lautsprecher rechnete der Browser den Knoten nicht.
    source.connect(this.node).connect(ctx.destination)
  }

  /** Beginnt neu, etwa beim Start der Wiedergabe. */
  reset(): void {
    this.meter = new Loudness()
    this.peak = 0
    this.node.port.postMessage(++this.run)
  }

  dispose(): void {
    this.node.port.onmessage = null
    this.node.port.postMessage("end")
    // Der Motor kann seinen Ausgang schon selbst getrennt haben.
    try { this.source.disconnect(this.node) } catch { /* hängt nicht mehr daran */ }
    this.node.disconnect()
  }
}
