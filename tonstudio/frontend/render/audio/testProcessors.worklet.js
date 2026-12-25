// Kleine Prozessoren für worklet.test.ts und realm.test.ts
/* global sampleRate, currentTime, currentFrame, registerProcessor, AudioWorkletProcessor */

/** Ausgang 0: Eingang mal `gain`, Ausgang 1: links `offset`, rechts die Uhr. Meldet Kanäle und Längen, wenn sie sich ändern. */
class Probe extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "gain", defaultValue: 1, minValue: 0, maxValue: 4 },
      { name: "offset", defaultValue: 0.5, automationRate: "k-rate" },
    ]
  }

  constructor({ processorOptions }) {
    super()
    this.port.postMessage({ sampleRate, options: processorOptions })
  }

  process([input], [scaled, info], { gain, offset }) {
    const seen = [input.length, gain.length, offset.length].join()
    if (seen !== this.seen) this.port.postMessage(this.seen = seen)
    const clean = [...scaled, ...info].every((side) => side.every((v) => v === 0))
    scaled.forEach((out, c) => {
      for (let i = 0; i < out.length; i++) out[i] = (input[c]?.[i] ?? 0) * (gain.length > 1 ? gain[i] : gain[0])
    })
    info[0].fill(clean ? offset[0] : NaN)
    info[1].fill(currentFrame === Math.round(currentTime * sampleRate) ? currentFrame : NaN)
    return true
  }
}
registerProcessor("probe", Probe)

/** Schickt alles zurück und gibt aus, wie viele Nachrichten schon da waren. */
class Echo extends AudioWorkletProcessor {
  constructor() {
    super()
    this.count = 0
    this.port.onmessage = ({ data }) => {
      if (data === "throw") throw new Error("Nachricht kaputt")
      this.count++
      this.port.postMessage(data)
    }
  }

  process(_, [[out]]) {
    out.fill(this.count)
    return true
  }
}
registerProcessor("echo", Echo)

/** Klingt so viele Blöcke lang, danach endet er oder wirft. */
class Short extends AudioWorkletProcessor {
  constructor({ processorOptions: { blocks, fail } }) {
    super()
    this.left = blocks
    this.fail = fail
  }

  process(_, [[out]]) {
    if (this.left < 1) throw new Error(this.fail ? "Absicht" : "nach dem Ende noch gerufen")
    out.fill(1)
    this.left--
    return this.left > 0 || this.fail
  }
}
registerProcessor("short", Short)
