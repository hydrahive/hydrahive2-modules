// Zeichnet im Test den Ton der Wiedergabe auf, samt genauer Uhrzeit des ersten Blocks.
registerProcessor("recorder", class extends AudioWorkletProcessor {
  process([input, probe]) {
    if (input.length) this.port.postMessage({ frame: currentFrame, left: input[0].slice(), right: (input[1] ?? input[0]).slice(), probe: probe[0]?.slice() })
    return true
  }
})
