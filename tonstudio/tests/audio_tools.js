// Gemeinsame Helfer der Prüfseiten: Klangbänke, Aufnahme, Messungen, Testspuren.
import { renderOffline } from "/frontend/engine/offline"
import { BasicSoundBank } from "/frontend/vendor/spessasynth/core/index.js"

export const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export const EIGEN = "e".repeat(32)
let gm
export const loadBank = async (id) => {
  if (id === "builtin") return (gm ??= fetch("/gm.sf3").then((r) => r.arrayBuffer()))
  if (id === EIGEN) return BasicSoundBank.getSampleSoundBankFile()
  throw new Error("gibt es nicht")
}

const PROBE_HZ = 997
/** Zeitstempel eines Blocks. Passen beide Nachbarn lückenlos zusammen, gilt ihr Wert und nicht der eigene. */
function stamp(blocks, k) {
  const { frame, left } = blocks[k], before = blocks[k - 1]?.frame, after = blocks[k + 1]?.frame
  return after - before === 2 * left.length ? before + left.length : frame
}
function lost(blocks, rate) {
  const c = 2 * Math.cos((2 * Math.PI * PROBE_HZ) / rate), size = blocks[0].left.length, end = blocks.length - 1
  // Auch der erste oder letzte Zeitstempel kann falsch sein: Es zählt das Paar vom Rand, das am besten passt
  const count = Math.min(...[0, 1].flatMap((i) => [end, end - 1].map((k) => Math.abs((blocks[k].frame - blocks[i].frame) / size - (k - i)))))
  let breaks = 0
  // Die ersten Blöcke auslassen: Dort setzt der Prüfton erst ein
  for (let i = 60; i < blocks.length; i++) {
    const a = blocks[i - 1].probe, b = blocks[i].probe, k = a?.length
    if (!a || !b || Math.abs(b[0] - (c * a[k - 1] - a[k - 2])) > 1e-3 || Math.abs(b[1] - (c * b[0] - a[k - 1])) > 1e-3) breaks++
  }
  return Math.max(count, breaks)
}

/** Zeichnet alles auf, was der Motor ausgibt. */
export async function recorder(ctx, source) {
  await ctx.audioWorklet.addModule("/recorder.js")
  const node = new AudioWorkletNode(ctx, "recorder", { numberOfInputs: 2, numberOfOutputs: 1, channelCount: 2, channelCountMode: "explicit" })
  const blocks = []
  node.port.onmessage = (e) => blocks.push(e.data)
  source.connect(node).connect(ctx.destination)
  // Prüfton auf eigenem Eingang, nicht hörbar: Fehlt ein Block, passt der Sinus an der Nahtstelle nicht mehr
  const tone = new OscillatorNode(ctx, { frequency: PROBE_HZ })
  tone.connect(node, 0, 1)
  tone.start()
  return {
    /**
     * Fehlende Stücke der Aufnahme. Der Zeitstempel allein genügt nicht: Chromium stempelt selten einen Block um eine
     * Blocklänge zu früh, obwohl Blockzahl und Prüfton lückenlos sind.
     */
    missing: () => lost(blocks, ctx.sampleRate),
    /** Gegenprobe: dieselbe Zählung, nachdem mitten in der Aufnahme `n` Blöcke entfernt wurden */
    missingWithout: (n) => lost(blocks.toSpliced(blocks.length >> 1, n), ctx.sampleRate),
    /** Ausschnitt ab einer Uhrzeit des Kontexts */
    cut(from, seconds) {
      const first = Math.round(from * ctx.sampleRate), length = Math.round(seconds * ctx.sampleRate)
      const out = [new Float32Array(length), new Float32Array(length)]
      for (const [k, b] of blocks.entries()) for (let i = 0, start = stamp(blocks, k) - first; i < b.left.length; i++) {
        const at = start + i
        if (at >= 0 && at < length) { out[0][at] = b.left[i]; out[1][at] = b.right[i] }
      }
      return out
    },
  }
}
export async function renderSong(song, from, to) {
  const buffer = await renderOffline(song, { from, to, sampleRate: 44100 }, loadBank)
  return [buffer.getChannelData(0), buffer.getChannelData(1)]
}

export const SR = 44100
export const rms = (d, a, b) => { let e = 0; for (let i = a; i < b; i++) e += d[i] * d[i]; return Math.sqrt(e / (b - a)) }
export const both = ([l, r], a, b) => Math.hypot(rms(l, a, b), rms(r, a, b))
export const mono = ([l, r]) => l.map((v, i) => v + r[i])
/** Einsatz: erster Wert über 5 % der Spitze im Fenster. Vor jeder Note ist es im Testsong still. */
export function onset(d, a, b) {
  let peak = 0
  for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(d[i]))
  for (let i = a; i < b; i++) if (Math.abs(d[i]) > peak * 0.05) return i / SR
  return NaN
}
/** Grundton in Hz: erste hohe Spitze der Autokorrelation */
export function pitch(d, a) {
  const n = 4096, corr = []
  for (let lag = 40; lag < 700; lag++) {
    let xy = 0, xx = 0, yy = 0
    for (let i = a; i < a + n; i++) { xy += d[i] * d[i + lag]; xx += d[i] ** 2; yy += d[i + lag] ** 2 }
    corr.push(xy / Math.sqrt(xx * yy || 1))
  }
  const limit = Math.max(...corr) * 0.93
  let i = corr.findIndex((c, k) => c >= limit && c >= (corr[k - 1] ?? 9) && c >= (corr[k + 1] ?? 9))
  if (i < 1) i = corr.indexOf(Math.max(...corr))
  const [l, m, r] = [corr[i - 1] ?? 0, corr[i], corr[i + 1] ?? 0]
  return SR / (i + 40 + (l - r) / (2 * (l - 2 * m + r) || 1))
}
/** Verschiebung in ms (bis ±23), bei der b am besten auf a liegt, und wie ähnlich beide dann sind (1 = gleich) */
export function shift(a, b, from, n, max = 1000) {
  const at = (lag, step) => {
    let xy = 0, xx = 0, yy = 0
    for (let i = from; i < from + n; i += step) { const x = a[i] ?? 0, y = b[i + lag] ?? 0; xy += x * y; xx += x * x; yy += y * y }
    return xy / Math.sqrt(xx * yy || 1)
  }
  let best = [-2, 0]
  for (let lag = -max; lag <= max; lag++) { const c = at(lag, 2); if (c > best[0]) best = [c, lag] }
  return { ms: best[1] / SR * 1000, gleich: at(best[1], 1) }
}

const extra = { role: "other", color: null, inserts: [], sends: {}, automation: [], transpose: 0, velocity_offset: 0, delay_ms: 0 }
export const spur = (id, pattern, instrument = {}, more = {}) => ({
  ...extra, id, name: id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm", ...instrument },
  parts: pattern ? [{ id: `b-${id}`, pattern_id: pattern, tick_start: 0, length: 7680, offset: 0, mute: false }] : [], ...more })
export const muster = (notes, events = [], length = 7680) => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
