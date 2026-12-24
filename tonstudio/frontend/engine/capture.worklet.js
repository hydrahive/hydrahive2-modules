// Aufnahme vom Mikrofon. Läuft unverändert im Audio-Thread: reines JavaScript, keine Importe. Gibt Stücke mit laufender Nummer
// und Zeit des AudioContext (in Samples) ab, dazu den Spitzenpegel. Fehlt etwas, springt die Zeit, oder das Loch steht dabei.
/* global currentFrame, sampleRate, registerProcessor, AudioWorkletProcessor */

/** So viele Samples hat ein Stück, rund 45 ms */
const CHUNK = 2048
/** Kam der Audio-Thread so viel zu spät dran, fehlt danach womöglich Klang. */
const LATE_MS = 40
/** So lange danach gelten Nullen als Loch */
const BLAME_S = 1
/** Kürzere und längere Strecken aus lauter Nullen sind keins */
const HOLE_MIN_S = 0.005
const HOLE_MAX_S = 2

class Capture extends AudioWorkletProcessor {
  constructor({ processorOptions: { channels } }) {
    super()
    this.channels = channels
    this.alive = true
    this.n = 0
    /** Der vorige Block wartet hier: Erst der nächste Zeitstempel bestätigt seinen. */
    this.held = null
    this.stamp = -1
    /** Zeit, zu der es lückenlos weitergeht. -1: noch kein Anfang */
    this.next = -1
    this.wall = 0
    this.blameUntil = -1
    this.zeros = this.zerosAt = 0
    this.sounded = this.blamed = false
    this.holes = []
    this.fresh()
    // Jede Nachricht beendet ihn. Was noch wartet, geht vorher hinaus.
    this.port.onmessage = () => {
      if (!this.alive) return
      this.alive = false
      if (this.held && this.next >= 0) this.commit(Math.max(this.next, this.stamp))
      this.flush()
      this.port.postMessage(null)
    }
  }

  fresh() {
    this.sides = Array.from({ length: this.channels }, () => new Float32Array(CHUNK))
    this.count = this.peak = 0
  }

  flush() {
    if (this.count === 0) return
    const sides = this.count === CHUNK ? this.sides : this.sides.map((side) => side.slice(0, this.count))
    this.port.postMessage({ n: this.n++, frame: this.frame, sides, peak: this.peak, holes: this.holes }, sides.map((side) => side.buffer))
    this.holes = []
    this.fresh()
  }

  /** Legt den wartenden Block an seine Zeit. */
  commit(at) {
    if (at !== this.next) this.flush()
    if (this.count === 0) this.frame = at
    const size = this.held[0].length
    for (let i = 0; i < size; i++) {
      let top = 0
      for (let side = 0; side < this.channels; side++) {
        const v = this.held[side][i]
        this.sides[side][this.count] = v
        top = Math.max(top, Math.abs(v))
      }
      this.count++
      this.peak = Math.max(this.peak, top)
      this.watch(at + i, top)
      if (this.count === CHUNK) {
        this.flush()
        this.frame = at + i + 1
      }
    }
    this.next = at + size
  }

  /**
   * Chromium lässt bei Überlast keine Blöcke aus, sondern schiebt dem Mikrofon Nullen unter. Ein echtes Mikrofon rauscht
   * immer: Lauter Nullen kurz nach einem verspäteten Block sind deshalb ein Loch.
   */
  watch(at, top) {
    if (top === 0) {
      if (this.zeros++ === 0) {
        this.zerosAt = at
        this.blamed = this.sounded && at < this.blameUntil
      }
      return
    }
    if (this.blamed && this.zeros >= HOLE_MIN_S * sampleRate && this.zeros <= HOLE_MAX_S * sampleRate) this.holes.push([this.zerosAt, this.zeros])
    this.sounded = true
    this.blamed = false
    this.zeros = 0
  }

  process([input]) {
    if (!this.alive) return false
    const frame = currentFrame
    const now = Date.now()
    if (this.held) {
      const size = this.held[0].length
      // Chromium stempelt selten einen einzelnen Block falsch. Beginnen darf es nur mit zwei Stempeln, die zueinander passen,
      // und eine Lücke zählt nur, wenn der nächste Stempel sie bestätigt.
      if (this.next < 0 && frame - this.stamp === size) this.next = this.stamp
      if (this.next >= 0) this.commit(Math.max(this.next, Math.min(this.stamp, frame - size)))
    }
    if (this.wall > 0 && now - this.wall > LATE_MS) this.blameUntil = frame + BLAME_S * sampleRate
    this.wall = now
    this.stamp = frame
    this.held ??= Array.from({ length: this.channels }, () => new Float32Array(input[0]?.length ?? 128))
    // Ohne Eingang (abgezogen) ist es still, die Zeit läuft weiter.
    this.held.forEach((side, i) => (input[i] ? side.set(input[i]) : side.fill(0)))
    return true
  }
}
registerProcessor("hh-capture", Capture)
