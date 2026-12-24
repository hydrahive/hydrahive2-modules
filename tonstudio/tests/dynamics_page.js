// Prüfseite für test_dynamics_browser.py: Seitenkette gemessen, Wiedergabe gegen Render. Alle Klänge entstehen hier.
import { Buses } from "/frontend/engine/buses"
import { addWorklet } from "/frontend/engine/library"
import { renderOffline } from "/frontend/engine/offline"
import { decoder, SampleStore } from "/frontend/engine/samples"
import { loadBank, muster, rms, spur, SR, wait } from "/audio_tools.js"
import { audio, wav } from "/mix_page.js"
import { aufbau, lied, start } from "/transport_page.js"

const db = (x) => +(20 * Math.log10(x || 1e-10)).toFixed(2)
const lager = () => new SampleStore(async (q) => (q === "kick.wav" ? wav(0.1, (t) => 0.8 * Math.sin(2 * Math.PI * 60 * t)) : wav(6, (t) => 0.3 * Math.sin(2 * Math.PI * 1000 * t))), decoder(SR))
const PAD = { source_rel: "ton.wav", start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 }
const teile = (pattern_id) => [{ id: "b" + pattern_id, pattern_id, tick_start: 0, length: 5760, offset: 0, mute: false }]
const KETTE = { on: true, source: "k", pitch: null, amount_db: 20, attack_ms: 10, release_ms: 100 }
/** Dauerton, der einem stummen Auslöser bei 0,5 s und 1,5 s ausweicht. Dazwischen schlägt bei 1 s eine andere Tonhöhe an. */
function song(fall) {
  const kette = { ...KETTE, ...(fall === "tonhoehe" && { pitch: 36 }), ...(fall === "aus" && { on: false }), ...(fall === "weg" && { source: "x" }) }
  const ton = spur("a", "t", {}, { parts: teile("t"), pads: { 69: PAD }, ...(fall === "gruppe" ? { group: "g" } : { sidechain: kette }) })
  const clips = [0.5, 1.5].map((t_start, i) => ({ id: "c" + i, source_rel: "kick.wav", t_start, src_start: 0, src_end: 0.1, gain_db: 0, fade_in: 0, fade_out: 0 }))
  const kick = fall === "audio" ? { ...audio({ clips }), id: "k", mute: true } : spur("k", "k", { drums: true }, { parts: teile("k"), mute: true })
  const mehr = fall === "gruppe" ? { groups: [{ id: "g", name: "", color: null, mute: false, solo: false, sidechain: kette }] } : {}
  return lied([ton, kick], { t: muster([[0, 5700, 69, 127]], [], 5760), k: muster([[480, 60, 36, 110], [960, 60, 38, 110], [1440, 60, 36, 110]], [], 5760) }, mehr)
}
const STELLEN = [0.45, 0.512, 0.56, 0.7, 0.95, 1.012, 1.2, 1.45, 1.512, 1.7]
/** Pegel in 5 ms an festen Stellen, bezogen auf den Ton vor dem ersten Schlag */
const verlauf = (d) => { const p = (t) => db(rms(d, Math.round(t * SR), Math.round((t + 0.005) * SR))); return STELLEN.map((t) => +(p(t) - p(0.4)).toFixed(2)) }

/** Songstellen, an denen `lauf` den Pegel misst: kurz nach jedem Schlag und dazwischen, in Sekunden der Wiedergabe */
const punkte = (d, stellen, ruhe) => { const p = (t) => db(rms(d, Math.round(t * SR), Math.round((t + 0.005) * SR))); return stellen.map((t) => +(p(t) - p(ruhe)).toFixed(1)) }
/** Klang durch die Busse im Offline-Kontext. `ton`: Zeit → [links, rechts] */
async function summe(ton, sekunden, limiter, masterDb = 0) {
  const ctx = new OfflineAudioContext(2, Math.round(sekunden * SR), SR); await addWorklet(ctx)
  const klang = ctx.createBuffer(2, ctx.length, SR), [l, r] = [klang.getChannelData(0), klang.getChannelData(1)]
  for (let i = 0; i < l.length; i++) [l[i], r[i]] = ton(i / SR, i)
  const b = new Buses(ctx, ctx.destination, { groups: [], masterDb, ...(limiter && { limiter: { on: true, ceiling_db: -1, release_ms: 100, ...limiter } }) }), q = new AudioBufferSourceNode(ctx, { buffer: klang })
  q.connect(b.input()); q.start(); const out = await ctx.startRendering()
  return { vor: [l, r], nach: [out.getChannelData(0), out.getChannelData(1)] }
}
const spitze = (sides) => Math.max(...sides.map((d) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))
/** Steile Schläge auf Rauschen und Ton, weit über 0 dB */
const hart = (() => { let s = 7; return (t, i) => { s = (s * 16807) % 2147483647; const n = s / 1073741823.5 - 1, k = t % 0.25 < 0.004 ? 3 : 0; return [0.6 * n + k * Math.sign(Math.sin(2 * Math.PI * 180 * t)), 0.9 * Math.sin(2 * Math.PI * 97 * t) + (i % 9001 === 0 ? -5 : 0)] } })()

window.run = {
  /** Spitze hinter dem Limiter */
  async spitzen(limiter, masterDb) { const { vor, nach } = await summe(hart, 3, limiter, masterDb); return { vor: db(spitze(vor)), nach: db(spitze(nach)) } },
  /** Unter der Obergrenze: derselbe Klang, nur später. Größte Abweichung und Versatz in ms */
  async leise() {
    const { vor, nach } = await summe((t) => [0.4 * Math.sin(2 * Math.PI * 333 * t), 0.3 * Math.sin(2 * Math.PI * 1234 * t)], 1, {}); let best = [9, 0]
    for (let v = 0; v < 400; v++) { let m = 0; for (let i = 20000; i < 30000; i++) m = Math.max(m, Math.abs(nach[0][i] - vor[0][i - v]), Math.abs(nach[1][i] - vor[1][i - v])); if (m < best[0]) best = [m, v] }
    return { abweichung: best[0], ms: +((best[1] / SR) * 1000).toFixed(2) }
  },
  /** Lauter Ton für 0,5 s, danach leise: Pegel im lauten Teil, kurz danach und später. Verzerrt er den reinen Ton? */
  async verlauf(release_ms) {
    const { nach: [l] } = await summe((t) => { const v = (t < 1 ? 2 : 0.2) * Math.sin(2 * Math.PI * 1000 * t); return [v, v] }, 2.5, { release_ms }), p = (a, b) => db(rms(l, Math.round(a * SR), Math.round(b * SR)) * Math.SQRT2)
    let x = 0, y = 0, e = 0; for (let i = Math.round(0.4 * SR); i < Math.round(0.9 * SR); i++) { x += l[i] * Math.cos((2 * Math.PI * 1000 * i) / SR); y += l[i] * Math.sin((2 * Math.PI * 1000 * i) / SR); e += l[i] ** 2 }
    const n = 0.5 * SR, grund = (2 * (x * x + y * y)) / n; return { laut: p(0.4, 0.9), gleich: p(1.01, 1.02), spaeter: p(2, 2.4), klirr: +(10 * Math.log10(Math.max(1e-12, e - grund) / grund)).toFixed(1) }
  },
  /** Ein Song mit sehr lauter Summe: Wiedergabe gegen Render, dazu Klick, Anzeige und Vorgriff */
  async song(limiter) {
    const s = { ...song("aus") }; s.master = { gain_db: 24, loudness_lufs: -14, ...(limiter && { limiter: { on: true, ceiling_db: -3, release_ms: 100 } }) }
    const store = lager(), a = await aufbau(s, { on: true, gainDb: 6, countInBars: 0 }, store); await a.t.loaded(); const at = await start(a, 0); await a.bis(at + 1.2)
    const reduction = a.engine.reduction(), pegel = db(a.engine.busLevel()); await a.bis(at + 1.6); a.t.stop(); await wait(100)
    const live = db(spitze(a.rec.cut(at, 1.4))), klick = db(spitze(a.recKlick.cut(at, 1.4))); await a.ende()
    const r = await renderOffline(s, { from: 0, to: 1.4, sampleRate: SR }, loadBank, undefined, store)
    return { live, render: db(spitze([r.getChannelData(0), r.getChannelData(1)])), klick, reduction: +reduction.toFixed(1), pegel }
  },
  /** Ein- und Ausschalten im Lauf bei einem leisen Ton: Der Pegel bleibt, nichts knackt */
  async umschalten() {
    const ctx = new AudioContext({ sampleRate: SR }); await addWorklet(ctx); const { recorder } = await import("/audio_tools.js"), aus = new GainNode(ctx), b = new Buses(ctx, aus), rec = await recorder(ctx, aus)
    const o = new OscillatorNode(ctx, { frequency: 200 }), g = new GainNode(ctx, { gain: 0.2 }); o.connect(g).connect(b.input()); o.start(); await wait(300); const at = ctx.currentTime
    for (const an of [true, false, true, false]) { b.set({ groups: [], masterDb: 0, ...(an && { limiter: { on: true, ceiling_db: -1, release_ms: 100 } }) }); await wait(350) }
    const [l] = rec.cut(at, 1.35), c = 2 * Math.cos((2 * Math.PI * 200) / SR), fehlt = rec.missing(); let sprung = 0; for (let i = 2; i < l.length; i++) sprung = Math.max(sprung, Math.abs(l[i] - c * l[i - 1] + l[i - 2]))
    const fenster = []; for (let i = 0; i + 882 < l.length; i += 882) fenster.push(db(rms(l, i, i + 882))); o.stop(); b.dispose(); await ctx.close()
    return { sprung, min: Math.min(...fenster), max: Math.max(...fenster), fehlt }
  },
  /** Seitenkette bei Loop, Sprung, Tempowechsel, Umschalten und eingefrorenem Auslöser. Der Dauerton ist ein Clip, er klingt auch nach einem Sprung weiter. */
  async lauf(fall) {
    const grund = song("noten"), kette = grund.tracks[0].sidechain, clip = { id: "c", source_rel: "ton.wav", t_start: 0, src_start: 0, src_end: 6, gain_db: 0, fade_in: 0, fade_out: 0 }
    const mit = (an) => ({ ...grund, tracks: [{ ...audio({ clips: [clip] }), ...(an && { sidechain: kette }) }, { ...grund.tracks[1], ...(fall === "eis" && { frozen: true }) }], ...(fall === "tempo" && { tempo_map: [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }] }) })
    const [an, aus] = [mit(true), mit(false)], a = await aufbau(an, undefined, lager()); await a.t.loaded()
    if (fall === "loop") a.t.setLoop({ from: 0, to: 960 })
    const at = await start(a, 0); let neu = 0
    // Erst nach dem Messpunkt bei 0,7 s springen: Beim Sprung selbst wird kurz überblendet.
    if (fall === "sprung") { await a.bis(at + 0.85); a.t.seek(1320); while (a.t.position() < 1325) await wait(2); neu = a.ctx.currentTime - (a.t.position() - 1320) / 960 - at }
    if (fall === "schalten") { await a.bis(at + 0.8); a.t.setSong(aus); await a.bis(at + 1.25); a.t.setSong(an) }
    await a.bis(at + 2.9); a.t.stop(); await wait(100); const d = a.rec.cut(at, 2.8)[0], fehlt = a.rec.missing(); await a.ende()
    // Schläge bei Tick 480, 960 und 1440, der Loop endet vor 960. Gemessen wird 12 ms und 0,2 s danach.
    const schlag = { loop: [0.5, 1.5, 2.5], sprung: [0.5, neu + 0.125], tempo: [0.5, 1, 2], schalten: [0.5, 1, 1.5], eis: [0.5, 1, 1.5] }[fall]
    return { werte: punkte(d, schlag.flatMap((t) => [t + 0.012, t + 0.2]), 0.4), fehlt }
  },
  async kette(fall) {
    const s = song(fall), store = lager(), a = await aufbau(s, undefined, store); await a.t.loaded()
    const at = await start(a, 0); await a.bis(at + 2.1); a.t.stop(); await wait(100)
    const live = verlauf(a.rec.cut(at, 2)[0]), fehlt = a.rec.missing(); await a.ende()
    return { live, render: verlauf((await renderOffline(s, { from: 0, to: 2, sampleRate: SR }, loadBank, undefined, store)).getChannelData(0)), fehlt }
  },
}
window.bereit = true
