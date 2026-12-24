// Dehnt einen Klang im eigenen Thread. Die Bibliothek ist ein Audio-Worklet. Hier bekommt sie dessen Umgebung nachgebaut und rechnet,
// so schnell sie kann: Als echtes Worklet startet sie in Chromium nach gut hundert Kontexten nicht mehr.
const BLOCK = 128
let Processor

globalThis.AudioWorkletProcessor = class {
  port = { postMessage: (message) => this.port.answer?.(message) }
}
globalThis.registerProcessor = (_name, made) => { Processor = made }

const fail = (e) => self.postMessage({ error: String(e) })
// Scheitert das WebAssembly, meldet die Bibliothek das nur so.
self.addEventListener("unhandledrejection", (e) => fail(e.reason))

/** `input`: Stelle in `channels` (Sekunden), an der das Ergebnis beginnt. `lead`: Vorlauf im Ergebnis (Samples), damit der Anfang voll klingt */
self.onmessage = async ({ data: { lib, channels, rate, input, frames, lead, tempo, config } }) => {
  try {
    globalThis.sampleRate = rate
    globalThis.currentTime = 0
    await import(/* @vite-ignore */ lib)
    const processor = new Processor({ numberOfOutputs: 1, outputChannelCount: [channels.length] })
    const waiting = new Map()
    await new Promise((ready) => { processor.port.answer = ([id, value]) => (id === "ready" ? ready() : waiting.get(id)?.(value)) })
    let id = 0
    const call = (...message) => new Promise((done) => { waiting.set(++id, done); processor.port.onmessage({ data: [id, ...message] }) })
    await call("configure", config)
    await call("addBuffers", channels)
    const before = Math.ceil(lead / BLOCK) * BLOCK
    await call("schedule", { active: true, input: input - (before / rate) * tempo, output: 0, outputTime: 0, rate: tempo })
    const out = channels.map(() => new Float32Array(frames)), block = channels.map(() => new Float32Array(BLOCK))
    for (let at = -before; at < frames; at += BLOCK) {
      globalThis.currentTime = (at + before) / rate
      processor.process([], [block])
      if (at >= 0) block.forEach((b, c) => out[c].set(b.subarray(0, Math.min(BLOCK, frames - at)), at))
    }
    self.postMessage({ out }, out.map((o) => o.buffer))
  } catch (e) {
    fail(e)
  }
}
