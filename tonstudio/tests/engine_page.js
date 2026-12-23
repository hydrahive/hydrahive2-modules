// Prüfseite für test_engine_browser.py: spielt den echten Klangmotor und misst. Läuft nur im Test.
import { createEngine } from "/frontend/engine/engine"
import { BasicSoundBank } from "/frontend/vendor/spessasynth/core/index.js"

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export const track = (id, more = {}) => ({
  id, soundfont: "builtin", program: 0, bank: 0, drums: false, gainDb: 0, pan: 0, mute: false, solo: false, ...more })
const many = (n, more) => Array.from({ length: n }, (_, i) => track(`t${i}`, more))
const EIGEN = "e".repeat(32)
let gm
const loadBank = async (id) => {
  if (id === "builtin") return (gm ??= fetch("/gm.sf3").then((r) => r.arrayBuffer()))
  if (id === EIGEN) return BasicSoundBank.getSampleSoundBankFile()
  throw new Error("gibt es nicht")
}
let ctx, engine
async function start(tracks) {
  ctx = new AudioContext()
  engine = await createEngine(ctx, loadBank)
  if (tracks) await engine.setTracks(tracks)
}
const stop = async () => { await engine.dispose(); await ctx.close() }

/** Höchster Pegel jeder Spur über eine Zeitspanne. */
async function watch(ids, ms) {
  const max = Object.fromEntries(ids.map((id) => [id, 0]))
  const end = performance.now() + ms
  while (performance.now() < end) {
    for (const id of ids) max[id] = Math.max(max[id], engine.level(id))
    await wait(15)
  }
  return max
}
async function play(id, ids, pitch = 60, ms = 250) {
  engine.noteOn(id, pitch, 110)
  const max = await watch(ids, ms)
  engine.panic()
  await wait(100)
  return max
}
/** Schwerpunkt des Spektrums in Hz: Hi-Hat liegt hoch, Klavier auf derselben Taste tief. */
async function brightness(id, pitch) {
  const an = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0 })
  engine.output.connect(an)
  engine.noteOn(id, pitch, 120)
  await wait(70)
  const db = new Float32Array(an.frequencyBinCount)
  an.getFloatFrequencyData(db)
  engine.panic()
  engine.output.disconnect(an)
  await wait(120)
  let sum = 0, weighted = 0
  db.forEach((d, i) => { const p = 10 ** (d / 10); sum += p; weighted += p * i })
  return Math.round((weighted / sum) * ctx.sampleRate / an.fftSize)
}

window.run = {
  code: async () => { try { await start(); await stop(); return null } catch (e) { return e.code ?? String(e) } },

  async getrennt(n) {
    const tracks = many(n), ids = tracks.map((t) => t.id)
    await start(tracks)
    const out = []
    for (const id of ids) out.push(Object.values(await play(id, ids)))
    await stop()
    return out
  },

  async mischen() {
    const ids = ["a", "b"], o = {}
    const set = (a, b) => engine.setTracks([track("a", a), track("b", b)])
    const both = async () => { for (const id of ids) engine.noteOn(id, 60, 110); const m = await watch(ids, 250); engine.panic(); await wait(100); return m }
    await start([track("a"), track("b")])
    o.offen = await both()
    await set({ mute: true }, {}); await wait(80); o.aStumm = await both()
    await set({}, { solo: true }); await wait(80); o.bSolo = await both()
    await set({ gainDb: -12 }, {}); await wait(80); o.aLeiser = await both()
    // im Klang: Orgelton halten, stumm schalten, wieder auf
    await set({ program: 19 }, {})
    engine.noteOn("a", 60, 110); await wait(300)
    o.haelt = engine.level("a")
    await set({ program: 19, mute: true }, {}); await wait(150); o.haeltStumm = engine.level("a")
    await set({ program: 19 }, {}); await wait(150); o.haeltWieder = engine.level("a")
    engine.noteOff("a", 60); await wait(1500); o.losgelassen = engine.level("a")
    await stop()
    return o
  },

  async nachbarn() {
    const tracks = many(18, { program: 19 }), o = {}
    await start(tracks)
    engine.noteOn("t17", 60, 110); engine.noteOn("t2", 60, 110); await wait(300)
    const rest = tracks.filter((t) => t.id !== "t5").reverse()
    await engine.setTracks([track("neu"), ...rest]); await wait(150)
    o.t17 = engine.level("t17"); o.t2 = engine.level("t2"); o.neuStill = engine.level("neu"); o.weg = engine.level("t5")
    engine.panic(); await wait(100)
    const ids = ["neu", ...rest.map((t) => t.id)]
    o.danach = []
    for (const id of ["neu", "t17", "t2"]) {
      const { [id]: eigen, ...andere } = await play(id, ids)
      o.danach.push([eigen, Math.max(...Object.values(andere))])
    }
    await stop()
    return o
  },

  async schlagzeug() {
    await start([track("d1", { drums: true }), track("d2", { drums: true }), ...many(14)])
    const o = { d1: await brightness("d1", 42), d2: await brightness("d2", 42), klavier: await brightness("t0", 42) }
    await engine.setTracks([track("d2", { drums: true }), ...many(15)])     // t14 übernimmt Kanal 10
    o.t14 = await brightness("t14", 42); o.d2danach = await brightness("d2", 42)
    await engine.setTracks([track("d2"), ...many(15)])
    o.d2alsKlavier = await brightness("d2", 42)
    await stop()
    return o
  },

  async panik() {
    await start([track("a", { program: 19 })])
    const t = ctx.currentTime
    engine.event("a", [0, "cc", 64, 127])
    engine.noteOn("a", 60, 110); engine.noteOn("a", 64, 110, t + 0.4); engine.noteOff("a", 64, t + 0.8)
    await wait(200)
    const vorher = engine.level("a")
    engine.panic(); await wait(100)
    const nachher = (await watch(["a"], 900)).a
    const wieder = (await play("a", ["a"])).a
    engine.noteOn("a", 60, 110, ctx.currentTime + 0.3)
    const zuFrueh = (await watch(["a"], 200)).a
    const geplant = (await watch(["a"], 400)).a
    await stop()
    return { vorher, nachher, wieder, zuFrueh, geplant }
  },

  /** Klavier klingt aus, der Sägezahn der eigenen Bank hält. Eine fehlende Bank meldet sich, der Rest spielt. */
  async baenke() {
    const o = {}
    const halten = async (id) => {
      engine.noteOn(id, 84, 110); await wait(200)
      const a = engine.level(id); await wait(1500)
      const b = engine.level(id); engine.panic(); await wait(150)
      return b / a
    }
    await start([track("gm"), track("eigen", { soundfont: EIGEN })])
    o.gm = await halten("gm"); o.eigen = await halten("eigen")
    try { await engine.setTracks([track("gm"), track("eigen", { soundfont: EIGEN }), track("x", { soundfont: "f".repeat(32) })]) }
    catch (e) { o.fehler = e.code }
    o.gmDanach = (await play("gm", ["gm"])).gm; o.eigenDanach = await halten("eigen")
    await stop()
    return o
  },

  /** Orgel hält den Ton, das Grundinstrument Klavier nicht. */
  async bankSpaeter() {
    const orgel = track("orgel", { program: 19 })
    await start([orgel])
    await engine.setTracks([orgel, track("eigen", { soundfont: EIGEN })])
    engine.noteOn("orgel", 84, 110); await wait(200)
    const a = engine.level("orgel"); await wait(1500)
    const b = engine.level("orgel")
    await stop()
    return b / a
  },

  async ersatzklang() {
    await start()
    const code = await engine.setTracks([track("x", { soundfont: "f".repeat(32) })]).catch((e) => e.code)
    const pegel = (await play("x", ["x"])).x
    await stop()
    return { code, pegel }
  },

  async instanzen(n) {
    const t0 = performance.now()
    await start(many(n * 16 - 15))
    const ms = Math.round(performance.now() - t0)
    const last = `t${n * 16 - 16}`
    const pegel = (await play(last, [last]))[last]
    window.halten = engine
    return { ms, pegel }
  },
}
window.bereit = true
// Ohne Klick muss die Seite selbst starten: Jeder Aufruf durch Playwright gilt dem Browser schon als Nutzeraktion.
if (location.hash === "#ohne-klick") console.log("code: " + (await window.run.code()))
