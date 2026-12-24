// Eigene Worklets des Klangmotors. Diese Datei läuft unverändert im Audio-Thread: reines JavaScript, keine Importe. Einstellungen
// kommen als AudioParam oder beim Anlegen, denn Nachrichten erreichen einen Worklet beim Rendern nicht zuverlässig.
/* global sampleRate, registerProcessor, AudioWorkletProcessor */

class Ending extends AudioWorkletProcessor {
  constructor() {
    super()
    this.alive = true
    this.port.onmessage = () => { this.alive = false }
  }
}
const param = (name, defaultValue, minValue, maxValue) => ({ name, defaultValue, minValue, maxValue, automationRate: "k-rate" })

/** So lange gilt eine Spitze weiter, sonst flatterte die Absenkung bei tiefen Tönen mit der Welle */
const PEAK_HOLD_S = 0.02
/** Ab dieser Spitze in dB beginnt die Absenkung, SPAN_DB darüber ist sie ganz da */
const FLOOR_DB = -50
const SPAN_DB = 20

/** Pegel des Auslösers → Absenkung. Gibt „Faktor minus 1“ aus, der Regler der Spur steht selbst auf 1. */
class Follower extends Ending {
  static get parameterDescriptors() {
    return [param("amount", 12, 0, 48), param("attack", 5, 1, 100), param("release", 200, 10, 2000)]
  }

  constructor() {
    super()
    this.peak = 0
    this.age = 0
    this.db = 0
  }

  process([input], [[out]], { amount, attack, release }) {
    const depth = amount[0]
    const down = Math.max(depth, 1) / ((attack[0] / 1000) * sampleRate)
    const up = Math.max(depth, 1) / ((release[0] / 1000) * sampleRate)
    const hold = PEAK_HOLD_S * sampleRate
    for (let i = 0; i < out.length; i++) {
      let now = 0
      for (const side of input) now = Math.max(now, Math.abs(side[i]))
      if (now >= this.peak) {
        this.peak = now
        this.age = 0
      } else if (++this.age > hold) this.peak = now
      const share = this.peak > 0 ? Math.min(1, Math.max(0, (20 * Math.log10(this.peak) - FLOOR_DB) / SPAN_DB)) : 0
      const goal = -depth * share
      this.db = goal < this.db ? Math.max(goal, this.db - down) : Math.min(goal, this.db + up)
      out[i] = this.db === 0 ? 0 : 10 ** (this.db / 20) - 1
    }
    return this.alive
  }
}
registerProcessor("hh-follower", Follower)

/** Vorausblick des Limiters. Um so viel kommt die Summe später an. */
const LOOK_S = 0.005
/** So oft meldet er, wie stark er gerade eingreift */
const REPORT_S = 0.05

/**
 * Limiter: Kein Wert liegt über der Obergrenze. Der kleinste nötige Faktor im Vorausblick gilt sofort, erholt sich langsam und
 * wird über den Vorausblick gemittelt. Der Mittelwert ist deshalb unten, wenn die Spitze ankommt, und springt nie.
 */
class Limiter extends Ending {
  static get parameterDescriptors() {
    return [param("ceiling", -1, -24, 0), param("release", 100, 10, 1000)]
  }

  constructor() {
    super()
    const size = this.size = Math.max(2, Math.round(LOOK_S * sampleRate))
    this.sound = [new Float32Array(size), new Float32Array(size)]
    this.factors = new Float64Array(size).fill(1)
    this.sum = size
    this.at = 0
    this.now = 1
    // Kleinster Faktor im Fenster: aufsteigende Schlange aus Wert und Zeitpunkt
    this.values = new Float64Array(size + 1)
    this.times = new Float64Array(size + 1)
    this.head = this.count = this.time = 0
    this.low = this.told = 1
    this.wait = 0
  }

  smallest(value) {
    const { values, times, size } = this
    const length = size + 1
    while (this.count > 0 && values[(this.head + this.count - 1) % length] >= value) this.count--
    const end = (this.head + this.count++) % length
    values[end] = value
    times[end] = this.time
    if (times[this.head] <= this.time - size) {
      this.head = (this.head + 1) % length
      this.count--
    }
    this.time++
    return values[this.head]
  }

  process([input], [out], { ceiling, release }) {
    // Einen Hauch darunter: Die Ausgabe rundet auf 32 Bit und läge sonst manchmal knapp darüber.
    const top = 10 ** (ceiling[0] / 20) * (1 - 1e-7)
    const rise = 1 - Math.exp(-1000 / (release[0] * sampleRate))
    const { size, sound, factors } = this
    const [left, right = left] = input
    for (let i = 0; i < out[0].length; i++) {
      const l = left ? left[i] : 0
      const r = right ? right[i] : 0
      const peak = Math.max(Math.abs(l), Math.abs(r))
      const need = this.smallest(peak > top ? top / peak : 1)
      this.now = need < this.now ? need : this.now + (need - this.now) * rise
      this.sum += this.now - factors[this.at]
      factors[this.at] = this.now
      sound[0][this.at] = l
      sound[1][this.at] = r
      this.at = (this.at + 1) % size
      // Gegen Rundungsfehler der laufenden Summe
      if (this.at === 0) this.sum = factors.reduce((a, b) => a + b, 0)
      const factor = Math.min(1, this.sum / size)
      this.low = Math.min(this.low, factor)
      for (let side = 0; side < out.length; side++) out[side][i] = Math.max(-top, Math.min(top, sound[side][this.at] * factor))
    }
    this.wait += out[0].length
    if (this.wait >= REPORT_S * sampleRate) {
      if (this.low !== this.told) this.port.postMessage(this.low)
      this.told = this.low
      this.low = 1
      this.wait = 0
    }
    return this.alive
  }
}
registerProcessor("hh-limiter", Limiter)

/** Lautheit: Bewertung nach ITU-R BS.1770, meldet je 100 ms die mittlere Leistung und die Spitze. Koeffizienten rechnet loudness.ts. */
class Loudness extends Ending {
  constructor({ processorOptions: { stages } }) {
    super()
    this.stages = stages
    this.length = Math.round(sampleRate / 10)
    this.start(0)
    // Eine Zahl beginnt neu, alles andere beendet ihn.
    this.port.onmessage = ({ data }) => {
      if (typeof data === "number") this.start(data)
      else this.alive = false
    }
  }

  /** `run` kommt mit jeder Meldung zurück: So lassen sich alte erkennen, die noch unterwegs waren. */
  start(run) {
    this.run = run
    this.state = [0, 1].map(() => this.stages.map(() => [0, 0]))
    this.clear()
  }

  clear() {
    this.count = this.power = this.peak = 0
  }

  process([input]) {
    const length = input[0]?.length ?? 128
    for (let i = 0; i < length; i++) {
      for (let side = 0; side < Math.min(2, input.length); side++) {
        let v = input[side][i]
        this.peak = Math.max(this.peak, Math.abs(v))
        this.stages.forEach(([b0, b1, b2, a1, a2], n) => {
          const z = this.state[side][n]
          const y = b0 * v + z[0]
          z[0] = b1 * v - a1 * y + z[1]
          z[1] = b2 * v - a2 * y
          v = y
        })
        this.power += v * v
      }
      if (++this.count === this.length) {
        this.port.postMessage([this.power / this.length, this.peak, this.run])
        this.clear()
      }
    }
    return this.alive
  }
}
registerProcessor("hh-loudness", Loudness)
