// Prüfseite für test_playback_browser.py: spielt einen Song ab, rendert ihn offline und misst beide Aufnahmen.
import { flattenSong } from "/frontend/core/flatten"
import { createEngine } from "/frontend/engine/engine"
import { renderOffline } from "/frontend/engine/offline"
import { Scheduler } from "/frontend/engine/scheduler"
import { songTracks } from "/frontend/engine/songTracks"
import { BasicSoundBank } from "/frontend/vendor/spessasynth/core/index.js"

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const EIGEN = "e".repeat(32)
let gm
const loadBank = async (id) => {
  if (id === "builtin") return (gm ??= fetch("/gm.sf3").then((r) => r.arrayBuffer()))
  if (id === EIGEN) return BasicSoundBank.getSampleSoundBankFile()
  throw new Error("gibt es nicht")
}

/** Zeichnet alles auf, was der Motor ausgibt. */
async function recorder(ctx, source) {
  await ctx.audioWorklet.addModule("/recorder.js")
  const node = new AudioWorkletNode(ctx, "recorder", { numberOfOutputs: 1, channelCount: 2, channelCountMode: "explicit" })
  const blocks = []
  node.port.onmessage = (e) => blocks.push(e.data)
  source.connect(node).connect(ctx.destination)
  return {
    /** Ausschnitt ab einer Uhrzeit des Kontexts */
    cut(from, seconds) {
      const first = Math.round(from * ctx.sampleRate), length = Math.round(seconds * ctx.sampleRate)
      const out = [new Float32Array(length), new Float32Array(length)]
      for (const b of blocks) for (let i = 0; i < b.left.length; i++) {
        const at = b.frame + i - first
        if (at >= 0 && at < length) { out[0][at] = b.left[i]; out[1][at] = b.right[i] }
      }
      return out
    },
  }
}
async function playSong(song, { from = 0, seconds, before }) {
  const ctx = new AudioContext({ sampleRate: 44100 })
  const engine = await createEngine(ctx, loadBank)
  await engine.setTracks(songTracks(song))
  const rec = await recorder(ctx, engine.output)
  const scheduler = new Scheduler(ctx, engine)
  const events = flattenSong(song)
  if (before) await before(scheduler, events, ctx)
  const start = scheduler.play(events, from)
  while (ctx.currentTime < start + seconds + 0.3) await wait(50)
  scheduler.stop()
  await wait(100)
  const cut = rec.cut(start, seconds)
  await engine.dispose(); await ctx.close()
  return cut
}
async function renderSong(song, from, to) {
  const buffer = await renderOffline(song, { from, to, sampleRate: 44100 }, loadBank)
  return [buffer.getChannelData(0), buffer.getChannelData(1)]
}

const SR = 44100
const rms = (d, a, b) => { let e = 0; for (let i = a; i < b; i++) e += d[i] * d[i]; return Math.sqrt(e / (b - a)) }
const both = ([l, r], a, b) => Math.hypot(rms(l, a, b), rms(r, a, b))
const mono = ([l, r]) => l.map((v, i) => v + r[i])
/** Einsatz: erster Wert über 5 % der Spitze im Fenster. Vor jeder Note ist es im Testsong still. */
function onset(d, a, b) {
  let peak = 0
  for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(d[i]))
  for (let i = a; i < b; i++) if (Math.abs(d[i]) > peak * 0.05) return i / SR
  return NaN
}
/** Grundton in Hz: erste hohe Spitze der Autokorrelation */
function pitch(d, a) {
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
function shift(a, b, from, n, max = 1000) {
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
const spur = (id, pattern, instrument = {}, more = {}) => ({
  ...extra, id, name: id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm", ...instrument },
  parts: pattern ? [{ id: `b-${id}`, pattern_id: pattern, tick_start: 0, length: 7680, offset: 0, mute: false }] : [], ...more })
const muster = (notes, events = [], length = 7680) => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
/**
 * Alle halbe Sekunde genau eine Note, reihum auf fünf Spuren, 18 Spuren insgesamt (zwei Synth-Instanzen). Mit
 * Tempowechseln: Die Ticks liegen verschieden weit auseinander, die Noten trotzdem im selben Abstand.
 */
export function testsong() {
  // je Halbe Sekunde: 480 Ticks bei 120 BPM, 240 bei 60, 720 bei 180
  const starts = [], tempo_map = [{ tick: 0, bpm: 120 }, { tick: 2400, bpm: 60 }, { tick: 3600, bpm: 180 }]
  for (let i = 0, tick = 0; i < 15; i++) { starts.push(tick); tick += i < 5 ? 480 : i < 10 ? 240 : 720 }
  const lang = (i) => (i < 5 ? 240 : i < 10 ? 120 : 360)
  const reihe = (k, tones) => tones.map((p, n) => [starts[n * 5 + k], lang(n * 5 + k), p, 100])
  const plan = starts.map((_, i) => ({ art: ["orgel", "schlag1", "eigen", "schlag2", "letzte"][i % 5] }))
  const tones = { orgel: [60, 64, 67], schlag1: [38, 42, 38], eigen: [69, 72, 57], schlag2: [42, 38, 42], letzte: [72, 55, 62] }
  plan.forEach((p, i) => { p.ton = tones[p.art][Math.floor(i / 5)] })
  // 'letzte' spielt ab der zweiten Note mit dem Tonhöhenrad einen Halbton höher und auf anderem Instrument
  const bend = starts[9] - 60
  plan[9].ton += 1; plan[14].ton += 1
  return { plan, song: {
    format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
    tempo_map, signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [],
    patterns: {
      orgel: muster(reihe(0, tones.orgel)), schlag1: muster(reihe(1, tones.schlag1)), eigen: muster(reihe(2, tones.eigen)),
      schlag2: muster(reihe(3, tones.schlag2)),
      letzte: muster(reihe(4, tones.letzte), [[bend, "bend", 12288], [bend, "program", 56], [bend, "cc", 7, 80]]),
    },
    tracks: [
      spur("orgel", "orgel", { program: 19 }, { gain_db: -6, pan: -0.5 }), spur("schlag1", "schlag1", { drums: true }, { pan: 0.4 }),
      spur("eigen", "eigen", { soundfont: EIGEN }, { gain_db: -12 }), spur("schlag2", "schlag2", { drums: true }, { pan: -0.4 }),
      ...Array.from({ length: 13 }, (_, i) => spur(`leer${i}`)), spur("letzte", "letzte", { program: 16 }),
    ],
    master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "" } }
}

/** Misst jede Note in beiden Aufnahmen. `soll` ist der Einsatz in Sekunden ab Anfang der Aufnahme. */
function messen(live, offline, plan) {
  const [l, o] = [mono(live), mono(offline)]
  return plan.map((p) => {
    const a = Math.round(p.soll * SR), b = Math.min(a + Math.round(0.45 * SR), l.length)
    const [el, eo] = [onset(l, a, b), onset(o, a, b)], n = Math.round(0.2 * SR)
    const il = Math.round(el * SR), io = Math.round(eo * SR)
    return { ...p, einsatzLive: (el - p.soll) * 1000, einsatzOffline: (eo - p.soll) * 1000, versatz: shift(o, l, a, n),
      tonLive: pitch(l, il + 2500), tonOffline: pitch(o, io + 2500),
      dbLive: 20 * Math.log10(both(live, il, il + n)), dbOffline: 20 * Math.log10(both(offline, io, io + n)) }
  })
}
const nur = (song, tracks, tempo_map = [{ tick: 0, bpm: 120 }]) => ({ ...song, tempo_map, tracks })

window.run = {
  /** Mit `from` mitten im Song, mit `neustart` nach einem abgebrochenen ersten Anlauf */
  async vergleich(from, neustart) {
    const { song, plan } = testsong()
    const seconds = 7.5 - from
    const before = neustart ? async (scheduler, events, ctx) => {
      const start = scheduler.play(events, 3.9)
      while (ctx.currentTime < start + 1.2) await wait(10)
      scheduler.stop()
    } : null
    const live = await playSong(song, { from, seconds, before })
    const t0 = performance.now()
    const offline = await renderSong(song, from, 7.5)
    const renderMs = Math.round(performance.now() - t0)
    return { renderMs, noten: messen(live, offline, plan.map((p, i) => ({ ...p, soll: i * 0.5 - from })).filter((p) => p.soll >= 0)) }
  },

  /** 16 Melodiespuren: Die letzte landet auf Kanal 10, der sonst Schlagzeug ist. */
  async kanal10() {
    const { song } = testsong()
    song.patterns.ton = muster([[480, 240, 69, 100]])
    const s = nur(song, [...Array.from({ length: 15 }, (_, i) => spur(`leer${i}`)), spur("zehn", "ton", { program: 16 })])
    return messen(await playSong(s, { seconds: 1 }), await renderSong(s, 0, 1), [{ art: "zehn", ton: 69, soll: 0.5 }])
  },

  async stopp() {
    const { song } = testsong()
    song.patterns.dicht = muster(Array.from({ length: 64 }, (_, i) => [i * 60, 60, 60 + (i % 12), 110]))
    const s = nur(song, [spur("a", "dicht", { program: 16 })])
    const ctx = new AudioContext({ sampleRate: SR }), engine = await createEngine(ctx, loadBank)
    await engine.setTracks(songTracks(s))
    const rec = await recorder(ctx, engine.output), scheduler = new Scheduler(ctx, engine)
    const start = scheduler.play(flattenSong(s))
    while (ctx.currentTime < start + 0.7) await wait(10)
    const stop = ctx.currentTime
    scheduler.stop(); await wait(900)
    const vorher = both(rec.cut(start, 0.6), 0, 26000), nachher = both(rec.cut(stop + 0.06, 0.7), 0, 30000)
    await engine.dispose(); await ctx.close()
    return { vorher, nachher }
  },

  /** Stumm, Solo und fehlende oder kaputte Klangbank im Render */
  async render() {
    const { song } = testsong(), o = {}
    song.patterns.ton = muster([[0, 960, 69, 100]])
    const pegel = async (...tracks) => { const r = await renderSong(nur(song, tracks), 0, 1); return both(r, 0, r[0].length) }
    const code = async (soundfont, load) => renderOffline(nur(song, [spur("a", "ton", { soundfont })]), { from: 0, to: 1, sampleRate: SR }, load).then(() => null, (e) => e.code ?? String(e))
    o.an = await pegel(spur("a", "ton")); o.stumm = await pegel(spur("a", "ton", {}, { mute: true }))
    o.solo = await pegel(spur("a", "ton"), spur("b", null, {}, { solo: true })); o.leer = await pegel()
    o.fehlt = await code("f".repeat(32), loadBank); o.kaputt = await code(EIGEN, async () => new ArrayBuffer(64))
    return o
  },
}
window.bereit = true
