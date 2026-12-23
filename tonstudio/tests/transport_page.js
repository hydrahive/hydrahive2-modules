// Prüfseite für test_transport_browser.py: bedient den Transport im echten Browser und misst die Aufnahme.
import { createEngine } from "/frontend/engine/engine"
import { Transport } from "/frontend/engine/transport"
import { both, loadBank, mono, muster, pitch, recorder, rms, spur, SR, wait } from "/audio_tools.js"

const TPS = 960 // Ticks je Sekunde bei 120 BPM
const ORGEL = { program: 16 }
export const lied = (tracks, patterns, more = {}) => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [],
  patterns, tracks, master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "", ...more })

/** Motor, Aufnahme und Transport. `log` hält fest, was der Transport meldet. `klick` nimmt den Klick getrennt auf, `samples` sind eigene Samples. */
export async function aufbau(song, klick, samples) {
  const ctx = new AudioContext({ sampleRate: SR }), engine = await createEngine(ctx, loadBank)
  const rec = await recorder(ctx, engine.output), log = [], ziel = klick && new GainNode(ctx)
  const recKlick = ziel && (await recorder(ctx, ziel)), t = new Transport(ctx, engine, ziel, samples)
  if (klick) t.setClick(klick)
  t.subscribe((e) => log.push(e.type === "state" ? e.state : e.type))
  t.setSong(song)
  return { ctx, engine, rec, recKlick, t, log,
    bis: async (time) => { while (ctx.currentTime < time) await wait(5) },
    ende: async () => { t.dispose(); await engine.dispose(); await ctx.close() } }
}
/** Uhrzeit, zu der Tick 0 erklingt */
const nullpunkt = (ctx, t) => {
  const now = ctx.currentTime
  return now - t.position() / TPS
}
export async function start(a, tick) {
  await a.t.play(tick)
  while (a.t.position() <= tick) await wait(2)
  return nullpunkt(a.ctx, a.t) + tick / TPS
}
/** Alle Einsätze: Der Pegel springt nach Stille wieder an. */
export function einsaetze([l, r], schwelle = 0.004) {
  const d = mono([l, r]), out = []
  let still = 1e9
  for (let i = 0; i < d.length; i++) {
    if (Math.abs(d[i]) < schwelle) { still++; continue }
    if (still > 0.03 * SR) out.push(i / SR)
    still = 0
  }
  return out
}
/** Sekunden nach `ab`, bis zuletzt etwas über -60 dB lag. Der Ausschnitt beginnt 0,1 s früher, negativ heißt: schon davor still. */
export function verklungen(rec, ab, dauer) {
  const letzter = (d) => { let i = d.length - 1; while (i >= 0 && Math.abs(d[i]) < 0.001) i--; return (i + 1) / SR - 0.1 }
  return Math.max(...rec.cut(ab - 0.1, dauer + 0.1).map(letzter))
}

export const run = (window.run = {
  /** Loop von 1 s, vier kurze Orgeltöne je Durchgang, der erste genau auf dem Loop-Anfang */
  async loop() {
    const toene = [0, 240, 480, 720].map((k, i) => [960 + k, 90, 72 + i * 2, 110])
    const a = await aufbau(lied([spur("a", "m", ORGEL)], { m: muster(toene) }))
    a.t.setLoop({ from: 960, to: 1920 })
    const at = await start(a, 960)
    await a.bis(at + 6.3)
    const position = a.t.position(), soll = 960 + (((a.ctx.currentTime - at) % 1) * TPS)
    a.t.stop(); await wait(100)
    const zeiten = einsaetze(a.rec.cut(at - 0.02, 6.2)).map((s) => s - 0.02)
    await a.ende()
    return { zeiten, position, soll, log: a.log }
  },

  /** Durchgehender Ton auf der ganzen Loop-Länge: Wie lang ist die Lücke am Loop-Punkt? */
  async luecke() {
    const a = await aufbau(lied([spur("a", "m", ORGEL)], { m: muster([[0, 3000, 69, 110]]) }))
    a.t.setLoop({ from: 0, to: 960 })
    const at = await start(a, 0)
    await a.bis(at + 3.4)
    a.t.stop(); await wait(100)
    const d = mono(a.rec.cut(at, 3.3)), n = Math.round(0.005 * SR), pegel = (s) => rms(d, Math.round(s * SR), Math.round(s * SR) + n)
    const mitte = rms(d, Math.round(0.4 * SR), Math.round(0.8 * SR)), out = []
    for (const p of [1, 2, 3]) {
      let min = 1
      for (let s = p - 0.05; s < p + 0.06; s += 0.001) min = Math.min(min, pegel(s))
      out.push(min / mitte)
    }
    await a.ende()
    return out
  },

  /** Springen im Lauf, zu einer Stelle mit anderem Instrumentstand. Wie lange dauert es, und klingt der alte Ton nach? */
  async springen() {
    const a = await aufbau(lied([spur("a", "m", ORGEL)], { m: muster([[0, 3000, 57, 110], [4800, 2000, 76, 110]]) }))
    const at = await start(a, 0)
    await a.bis(at + 0.6)
    const rufe = a.ctx.currentTime
    a.t.seek(4800)
    await a.bis(rufe + 1)
    const position = a.t.position()
    a.t.stop(); await wait(100)
    const vor = 0.05, nach = mono(a.rec.cut(rufe - vor, 0.95))
    // Stille zwischen altem und neuem Ton
    let i = 0
    while (i < nach.length && rms(nach, i, i + 64) > 0.001) i += 64
    const still = i / SR - vor
    while (i < nach.length && Math.abs(nach[i]) < 0.004) i++
    const neu = i / SR - vor, ton = pitch(nach, i + Math.round(0.2 * SR))
    const o = { still, neu, ton, position, log: a.log }
    a.t.seek(100); o.ruhe = a.t.position()
    await a.ende()
    return o
  },

  /** Stopp mitten in dichten, lang gehaltenen Noten mit Haltepedal auf mehreren Spuren */
  async stopp() {
    const noten = Array.from({ length: 120 }, (_, i) => [i * 40, 3000, 40 + (i * 7) % 45, 110])
    const spuren = [0, 16, 48, 0].map((program, i) => spur(`s${i}`, "m", { program, drums: i === 3 }))
    const a = await aufbau(lied(spuren, { m: muster(noten, [[0, "cc", 64, 127]]) }))
    const at = await start(a, 0)
    await a.bis(at + 1.5)
    const rufe = a.ctx.currentTime
    a.t.stop()
    await a.bis(rufe + 3)
    const vorher = both(a.rec.cut(at + 1, 0.4), 0, 17000), still = verklungen(a.rec, rufe, 2.8)
    const o = { vorher, still, position: a.t.position(), soll: (rufe - at) * TPS, log: a.log }
    await a.ende()
    return o
  },

  /** Der Song endet von selbst: Meldung, Position am Ende, danach beginnt Play von vorn. */
  async songende() {
    const a = await aufbau(lied([{ ...spur("a", "m", ORGEL), parts: [{ id: "p", pattern_id: "m", tick_start: 0, length: 960, offset: 0, mute: false }] }],
      { m: muster([[0, 960, 69, 110]], [], 960) }))
    const at = await start(a, 0)
    while (a.t.state() !== "stopped") await wait(5)
    const o = { nach: a.ctx.currentTime - at, position: a.t.position() }
    await wait(1200)
    o.danach = both(a.rec.cut(at + 2, 0.15), 0, 6000)
    await a.t.play(); o.wieder = a.t.position(); a.t.stop()
    // Ein Stopp, der kommt, solange Play noch auf Klänge wartet, gewinnt
    a.t.setSong(lied([spur("neu", "m", { soundfont: "e".repeat(32) })], { m: muster([[0, 960, 69, 110]]) }))
    const p = a.t.play(0); a.t.stop(); await p
    o.abgebrochen = a.t.state(); o.log = a.log
    await a.ende()
    return o
  },
})
window.bereit = true
