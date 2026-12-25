// Bausteine, die der Render ohne Browser noch nicht rechnen kann. Sie scheitern beim Anlegen: Ein Song, dem still ein Effekt
// fehlt, fiele sonst niemandem auf. Wer einen baut, nimmt ihn hier heraus.

function missing(name: string, what: string): new (...args: unknown[]) => never {
  // Eine echte Klasse mit dem richtigen Namen, damit auch `instanceof` und Fehlermeldungen stimmen
  return { [name]: class {
    constructor() {
      throw new DOMException(`${what} (${name}) kann der Render ohne Browser noch nicht`, "NotSupportedError")
    }
  } }[name] as unknown as new (...args: unknown[]) => never
}

export const MISSING = {
  BiquadFilterNode: missing("BiquadFilterNode", "Filter und Klangregelung"),
  DynamicsCompressorNode: missing("DynamicsCompressorNode", "Den Kompressor"),
  WaveShaperNode: missing("WaveShaperNode", "Den Verzerrer"),
  ConvolverNode: missing("ConvolverNode", "Den Hall"),
  OscillatorNode: missing("OscillatorNode", "Den Oszillator"),
  AudioBufferSourceNode: missing("AudioBufferSourceNode", "Audiospuren und eigene Samples"),
}
