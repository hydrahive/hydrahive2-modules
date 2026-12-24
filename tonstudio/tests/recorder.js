// Zeichnet im Test den Ton der Wiedergabe auf, samt genauer Uhrzeit des ersten Blocks.
registerProcessor("recorder", class extends AudioWorkletProcessor {
  process([input, probe]) {
    // Spielt gerade nichts, hat der Eingang keine Kanäle. Das ist Stille und keine Lücke in der Aufnahme.
    if (!input.length && !this.begun) return true
    this.begun = true
    const left = input[0]?.slice() ?? new Float32Array(probe[0]?.length ?? 128)
    this.port.postMessage({ frame: currentFrame, left, right: (input[1] ?? left).slice(), probe: probe[0]?.slice() })
    return true
  }
})
