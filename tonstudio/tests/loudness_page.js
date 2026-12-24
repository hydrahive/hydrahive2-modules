// Prüfseite für test_loudness_browser.py: dieselben Signale wie ffmpeg, als fertiger Klang und als laufende Messung.
import { addWorklet } from "/frontend/engine/library"
import { loudnessOf, LoudnessMeter } from "/frontend/engine/loudness"

const lade = async (name) => {
  const roh = await (await fetch(name)).arrayBuffer(), ctx = new OfflineAudioContext(2, 1, 48000), b = await ctx.decodeAudioData(roh)
  return b
}
window.run = {
  async fertig(name) { const b = await lade(name); return loudnessOf(Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), b.sampleRate) },
  /** Erst laut, dann Neustart und leise: Danach zählt nichts von vorher. Zweimal abbauen darf nicht scheitern. */
  async neustart() {
    const ctx = new AudioContext({ sampleRate: 48000 }); await addWorklet(ctx); const an = new GainNode(ctx, { gain: 0.5 }), o = new OscillatorNode(ctx, { frequency: 1000 }), werte = []
    const m = new LoudnessMeter(ctx, an, (s) => werte.push(s)); o.connect(an); o.start(); const warte = (ms) => new Promise((r) => setTimeout(r, ms)); await warte(1500); const vorher = werte.at(-1)
    an.gain.value = 0.005; await warte(250); m.reset(); werte.length = 0; await warte(1500); const erster = werte[0], nachher = werte.at(-1)
    an.disconnect(); m.dispose(); await ctx.close(); return { vorher, erster, nachher }
  },
  /** Laufende Messung im Offline-Kontext: Der Worklet meldet jeden Schritt, die letzten kommen kurz nach dem Rendern an. */
  async laufend(name) {
    const b = await lade(name), ctx = new OfflineAudioContext(2, b.length, b.sampleRate); await addWorklet(ctx)
    const q = new AudioBufferSourceNode(ctx, { buffer: b }), an = new GainNode(ctx); let letzter = null, schritte = 0
    const m = new LoudnessMeter(ctx, an, (s) => { letzter = s; schritte++ }); q.connect(an); q.start(); await ctx.startRendering()
    for (let alt = -1; alt !== schritte;) { alt = schritte; await new Promise((r) => setTimeout(r, 200)) }
    m.dispose(); return { ...letzter, schritte }
  },
}
window.bereit = true
