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
