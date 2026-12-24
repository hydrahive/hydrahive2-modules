// Prüfseite für test_effects_browser.py: jeder Effekt einzeln gemessen, dazu Wiedergabe gegen Render. Alle Klänge entstehen hier.
import { DEFAULTS, RETURN_DEFAULTS } from "/frontend/edit/effectModel"
import { PRESETS } from "/frontend/edit/effectPresets"
import { Buses } from "/frontend/engine/buses"
import { freezeTrack } from "/frontend/engine/freeze"
import { renderOffline } from "/frontend/engine/offline"
import { planTempo, quarterAt } from "/frontend/engine/returns"
import { decoder, SampleStore } from "/frontend/engine/samples"
import { Strip } from "/frontend/engine/strip"
import { loadBank, muster, rms, spur, SR, wait } from "/audio_tools.js"
import { audio, wav } from "/mix_page.js"
import { aufbau, lied, start } from "/transport_page.js"

const db = (x) => +(20 * Math.log10(x || 1e-10)).toFixed(2)
const sinus = (hz, amp = 0.1) => (t) => amp * Math.sin(2 * Math.PI * hz * t)
const an = (name, werte = {}) => {
  const grund = DEFAULTS[name], out = { ...grund, on: true }
  for (const [k, v] of Object.entries(werte)) out[k] = typeof v === "object" ? { ...grund[k], ...v } : v
  return { [name]: out }
}
/** Ein Kanalzug im Offline-Kontext. `ton`: Zeit → Wert. `later(ctx, zug, busse)` darf planen. */
async function zug(ton, sekunden, { effects, sends, returns, karte, later } = {}) {
  const ctx = new OfflineAudioContext(2, Math.round(sekunden * SR), SR), klang = ctx.createBuffer(2, ctx.length, SR), d = klang.getChannelData(0)          // zwei Kanäle: Ein Mono-Klang läge in der Mitte 3 dB tiefer
  for (let i = 0; i < d.length; i++) d[i] = ton(i / SR)
  klang.copyToChannel(d, 1)
  const b = new Buses(ctx, ctx.destination, { groups: [], masterDb: 0, returns }, karte && quarterAt(karte, 0)), s = new Strip(ctx, b.input(), { gainDb: 0, pan: 0, audible: true, effects })
  s.send(sends, b.send, true)
  if (karte) planTempo(b, karte, 0, sekunden)
  later?.(ctx, s, b)
  const q = new AudioBufferSourceNode(ctx, { buffer: klang }); q.connect(s.input); q.start()
  const out = await ctx.startRendering()
  return [out.getChannelData(0), out.getChannelData(1)]
}
const pegel = (d, a, b) => db(rms(d, Math.round(a * SR), Math.round(b * SR)))
/** Anteil einer Frequenz, in dB */
function linie(d, hz, a = 0.3, b = 0.8) {
  let x = 0, y = 0; const von = Math.round(a * SR), bis = Math.round(b * SR)
  for (let i = von; i < bis; i++) { x += d[i] * Math.cos((2 * Math.PI * hz * i) / SR); y += d[i] * Math.sin((2 * Math.PI * hz * i) / SR) }
  return db((2 * Math.hypot(x, y)) / (bis - von))
}
const klick = (t) => (t < 0.002 ? 0.8 * Math.sin(2 * Math.PI * 1000 * t) : 0)
/** Zeiten und Pegel der Einsätze einer Seite */
function schlaege(d, schwelle = 0.004) {
  const out = []; let still = 1e9
  for (let i = 0; i < d.length; i++) {
    if (Math.abs(d[i]) < schwelle) { still++; continue }
    if (still > 0.03 * SR) out.push(+(i / SR).toFixed(4))
    still = 0
  }
  return out
}
/** Größte Abweichung eines reinen Tons von sich selbst: verrät Knacken */
function sprung(d, hz, a, b) {
  const c = 2 * Math.cos((2 * Math.PI * hz) / SR); let m = 0
  for (let i = Math.round(a * SR); i < b * SR; i++) m = Math.max(m, Math.abs(d[i] - c * d[i - 1] + d[i - 2]))
  return m
}
const lager = () => new SampleStore(async () => wav(6, (t) => 0.3 * Math.sin(2 * Math.PI * 220 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 1.5 * t)) + 0.05 * Math.sin(2 * Math.PI * 3000 * t)), decoder(SR))
const PAD = { source_rel: "ton.wav", start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 }
/** Nach einer Sekunde halbes Tempo, das Echo klingt nur einmal. */
const TEMPO = { tempo_map: [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }], returns: { echo: { ...RETURN_DEFAULTS.echo, note: "1/8", feedback: 0 } } }
const NOTEN = { m: muster([[0, 5700, 69, 110]], [], 5760) }
const teile = [{ id: "b", pattern_id: "m", tick_start: 0, length: 5760, offset: 0, mute: false }]
/** Ohne Chorus: Der schwingt frei und steht live bei jedem Start woanders. */
const ALLE = { ...an("filter", { type: "highpass", freq: 90 }), ...an("eq", { low: { gain_db: 3 }, high: { gain_db: 3 } }), ...an("compressor", { gain_db: 4 }), ...an("distortion", { drive_db: 12 }) }

window.run = {
  async neutral() {
    const ton = (t) => 0.3 * Math.sin(2 * Math.PI * 330 * t) + 0.1 * Math.sin(2 * Math.PI * 5000 * t)
    const [ohne] = await zug(ton, 0.5), [aus] = await zug(ton, 0.5, { effects: { ...an("filter"), filter: { ...DEFAULTS.filter, freq: 100 } }, sends: { reverb: 0 } })
    let d = 0; for (let i = 0; i < ohne.length; i++) d = Math.max(d, Math.abs(ohne[i] - aus[i]))
    return d
  },
  /** Verstärkung je Frequenz */
  async kurve(name, werte, frequenzen) {
    const out = []
    for (const hz of frequenzen) { const [l] = await zug(sinus(hz), 0.8, { effects: an(name, werte) }); out.push(+(linie(l, hz) + 20).toFixed(2)) }
    return out
  },
  async kompressor(werte, spitzen) {
    const out = []
    for (const p of spitzen) { const [l] = await zug(sinus(500, 10 ** (p / 20)), 2, { effects: an("compressor", werte) }); out.push(+linie(l, 500, 1.4, 1.9).toFixed(2)) }
    return out
  },
  async verzoegerung(name) {
    const eins = (t) => (t >= 0.1 && t < 0.1 + 1 / SR ? 0.05 : 0), [ohne] = await zug(eins, 0.3), [mit] = await zug(eins, 0.3, { effects: an(name, name === "distortion" ? { drive_db: 0, tone_hz: 20000 } : { threshold_db: 0 }) })
    const ort = (d) => d.reduce((m, v, i) => (Math.abs(v) > Math.abs(d[m]) ? i : m), 0)
    return ((ort(mit) - ort(ohne)) / SR) * 1000
  },
  async obertoene(drive) {
    const [l] = await zug(sinus(500, 0.3), 1, { effects: an("distortion", { drive_db: drive, tone_hz: 20000 }) })
    return { grund: linie(l, 500), dritter: linie(l, 1500), fuenfter: linie(l, 2500), pegel: pegel(l, 0.3, 0.8) }
  },
  /** Halb trocken, halb verzerrt: Nichts darf sich auslöschen */
  async mischung() { const out = []; for (const hz of [200, 2000, 9000]) { const [l] = await zug(sinus(hz, 0.02), 0.8, { effects: an("distortion", { drive_db: 0, tone_hz: 20000, mix: 0.5 }) }); out.push(+(linie(l, hz) - db(0.02)).toFixed(2)) } return out },
  async chorus() {
    const breit = async (effects) => { const [l, r] = await zug(sinus(440, 0.2), 3, { effects }), m = l.map((v, i) => (v + r[i]) / 2), s = l.map((v, i) => (v - r[i]) / 2); return { seite: pegel(s, 0.5, 2.9), mitte: pegel(m, 0.5, 2.9), l: pegel(l, 0.5, 2.9), r: pegel(r, 0.5, 2.9) } }
    return { ohne: await breit(undefined), mit: await breit(an("chorus")) }
  },
  async echo(werte, karte = [{ tick: 0, bpm: 120 }], sekunden = 2, wann = [0]) {
    const [l, r] = await zug((t) => wann.reduce((n, w) => n + (t >= w ? klick(t - w) : 0), 0), sekunden, { sends: { echo: 1 }, returns: { echo: { ...RETURN_DEFAULTS.echo, ...werte } }, karte })
    const spitze = (d, at) => db(d.subarray(Math.max(0, Math.round((at - 0.002) * SR)), Math.round((at + 0.02) * SR)).reduce((m, v) => Math.max(m, Math.abs(v)), 0)), a = schlaege(l), b = schlaege(r)
    return { l: a, r: b, laut: a.map((t) => spitze(l, t)) }
  },
  /** Abklingen: Sekunden bis −60 dB, aus der Schröder-Kurve zwischen −5 und −35 dB hochgerechnet, dazu der Einsatz */
  async hall(werte) {
    const L = { ...RETURN_DEFAULTS.reverb, ...werte }, ohne = await zug(klick, L.length_s + 1), mit = await zug(klick, L.length_s + 1, { sends: { reverb: 1 }, returns: { reverb: L } }), d = mit[0].map((v, i) => v - ohne[0][i])
    const e = new Float64Array(d.length); let sum = 0; for (let i = d.length - 1; i >= 0; i--) e[i] = sum += d[i] * d[i]
    const bei = (x) => e.findIndex((v) => 10 * Math.log10(v / e[0]) <= x) / SR
    // Über viele Töne gemittelt und auf den Klick selbst bezogen: Ein Raum aus Rauschen hat bei einzelnen Tönen zufällig tiefe Kerben.
    const band = (ab) => { const kraft = (x, a, b) => Array.from({ length: 40 }, (_, i) => 10 ** (linie(x, ab * (1 + i / 40), a, b) / 10)).reduce((n, v) => n + v, 0); return 10 * Math.log10(kraft(d, 0.02, 0.3) / kraft(ohne[0], 0, 0.28)) }
    return { t60: +((bei(-35) - bei(-5)) * 2).toFixed(3), einsatz: schlaege(d, 0.0005)[0], hoehen: band(6000) - band(500), energie: db(Math.sqrt(e[0] / ohne[0].reduce((n, v) => n + v * v, 0))) }
  },
  /** Wiedergabe gegen Render für eine Spur mit eigenem Sample. `eis`: dieselbe Orgel gefroren und nicht */
  async wege(fall) {
    const faelle = {
      alle: { effects: ALLE }, ...Object.fromEntries(["filter", "eq", "compressor", "distortion", "chorus"].map((n) => [n, { effects: an(n, PRESETS[n][Object.keys(PRESETS[n])[0]]) }])), hall: { sends: { reverb: 0.7 } }, echo: { sends: { echo: 0.7 } }, stumm: { effects: ALLE, sends: { reverb: 1, echo: 1 }, mute: true },
      gruppe: { group: "g" }, tempo: { sends: { echo: 1 } },
    }
    const store = lager(), s = lied([spur("a", "m", {}, { parts: teile, pads: { 69: PAD }, ...faelle[fall] })], NOTEN, fall === "gruppe" ? { groups: [{ id: "g", name: "", color: null, mute: false, solo: false, effects: ALLE, sends: { reverb: 0.5 } }] } : fall === "tempo" ? TEMPO : {})
    const a = await aufbau(s, undefined, store); await a.t.loaded(); const at = await start(a, 0); await a.bis(at + 2.3); a.t.stop(); await wait(100)
    const live = a.rec.cut(at, 2.1), fehlt = a.rec.missing(); await a.ende()
    const r = await renderOffline(s, { from: 0, to: 2.1, sampleRate: SR }, loadBank, undefined, store), fenster = [[0.3, 0.7], [0.9, 1.3], [1.5, 2]]
    const werte = (k) => fenster.flatMap(([x, y]) => k.map((d) => pegel(d, x, y)))
    return { live: werte(live), render: werte([r.getChannelData(0), r.getChannelData(1)]), fehlt }
  },
  /** Kurze Töne, einer genau auf dem Tempowechsel bei 1 s: Einsätze in der Wiedergabe und im Render */
  async wechsel() {
    const kurz = new SampleStore(async () => wav(0.05, (t) => 0.5 * Math.sin(2 * Math.PI * 1000 * t)), decoder(SR)), noten = { m: muster([[0, 60, 69, 110], [960, 60, 69, 110]], [], 5760) }
    const s = lied([spur("a", "m", {}, { parts: teile, pads: { 69: PAD }, sends: { echo: 1 } })], noten, TEMPO)
    const a = await aufbau(s, undefined, kurz); await a.t.loaded(); const at = await start(a, 0); await a.bis(at + 2.2); a.t.stop(); await wait(100)
    const live = schlaege(a.rec.cut(at, 2)[0], 0.01), fehlt = a.rec.missing(); await a.ende()
    return { live, render: schlaege((await renderOffline(s, { from: 0, to: 2, sampleRate: SR }, loadBank, undefined, kurz)).getChannelData(0), 0.01), fehlt }
  },
  /** Nur der Nachhall nach einem kurzen Ton, Gruppe auf 0 und −12 dB: Die Anteile ihrer Spur folgen dem Gruppen-Fader. */
  async gruppenhall(art) {
    const out = []
    for (const gain_db of [0, -12]) {
      const kurz = new SampleStore(async () => wav(0.2, (t) => 0.5 * Math.sin(2 * Math.PI * 500 * t)), decoder(SR)), gleich = { group: "g", sends: { reverb: 1 } }
      const t = art === "clip" ? audio({ ...gleich, clips: [{ id: "c", source_rel: "ton.wav", t_start: 0, src_start: 0, src_end: 0.2, gain_db: 0, fade_in: 0, fade_out: 0 }] }) : spur("a", "m", {}, { ...gleich, parts: teile, pads: { 69: PAD } })
      const s = lied([t, spur("z", null)], { m: muster([[0, 100, 69, 110]], [], 5760) }, { groups: [{ id: "g", name: "", color: null, mute: false, solo: false, gain_db }] })
      const a = await aufbau(s, undefined, kurz); await a.t.loaded(); a.t.setOpenEnd(true); const at = await start(a, 0); await a.bis(at + 1.2); a.t.stop(); await wait(100)
      const o = { live: pegel(a.rec.cut(at, 1)[0], 0.4, 0.9) }; await a.ende()
      if (art !== "clip") o.render = pegel((await renderOffline(s, { from: 0, to: 1, sampleRate: SR }, loadBank, undefined, kurz)).getChannelData(0), 0.4, 0.9)
      out.push(o)
    }
    return out
  },
  /** Eingefroren mit Effekten klingt wie nicht eingefroren: Sie wirken genau einmal. */
  async eis() {
    const out = []
    for (const frozen of [false, true]) {
      const s = lied([spur("a", "m", { program: 16 }, { parts: teile, ...(frozen && { frozen }), effects: an("eq", { low_mid: { freq: 440, gain_db: 12 } }), sends: { reverb: 0.4 } })], NOTEN)
      const a = await aufbau(s); if (frozen) a.t.setFrozen([await freezeTrack(s, s.tracks[0], SR, loadBank)])
      const at = await start(a, 0); await a.bis(at + 1.8); a.t.stop(); await wait(100); out.push(a.rec.cut(at, 1.6).map((d) => pegel(d, 0.7, 1.5))); await a.ende()
    }
    return out
  },
  /** Im echten Kontext alles verstellen, ein- und ausschalten: Der Ton darf nicht knacken. Dazu Panik mit langem Hall. */
  async imLauf(ruhe) {
    const { recorder } = await import("/audio_tools.js"), ctx = new AudioContext({ sampleRate: SR }), b = new Buses(ctx, ctx.destination), z = { gainDb: 0, pan: 0, audible: true }, s = new Strip(ctx, b.input(), z)
    const aus = new GainNode(ctx); s.route(aus); const rec = await recorder(ctx, aus), o = new OscillatorNode(ctx, { frequency: 440 }), g = new GainNode(ctx, { gain: 0.2 }); o.connect(g).connect(s.input); o.start(); await wait(300)
    const at = ctx.currentTime, staende = [an("filter", { freq: 2000 }), an("filter", { freq: 900 }), { ...an("filter", { freq: 900 }), ...an("eq", { low: { gain_db: 6 } }) }, an("eq", { low: { gain_db: -6 } }), an("filter", { type: "highpass", freq: 100 }), undefined]
    for (const e of staende) { if (!ruhe) s.set({ ...z, effects: e }); await wait(200) }
    const [l] = rec.cut(at, 1.2), m = sprung(l, 440, 0.01, 1.19), fehlt = rec.missing(); o.stop(); s.dispose(); b.dispose(); await ctx.close()
    return { sprung: m, fehlt }
  },
  async panik() {
    const s = lied([spur("a", "m", { program: 16 }, { parts: teile, sends: { reverb: 1, echo: 1 } })], NOTEN, { returns: { reverb: { ...RETURN_DEFAULTS.reverb, length_s: 8 } } })
    const a = await aufbau(s), at = await start(a, 0); await a.bis(at + 1.2); const stopp = a.ctx.currentTime; a.t.stop(); await a.bis(stopp + 0.8); const p = a.ctx.currentTime; a.t.panic(); await a.bis(p + 0.7)
    const o = { nachStopp: pegel(a.rec.cut(stopp + 0.4, 0.3)[0], 0, 0.3), nachPanik: pegel(a.rec.cut(p + 0.3, 0.3)[0], 0, 0.3) }; await a.t.play(0); await a.bis(a.ctx.currentTime + 1); o.wieder = db(a.engine.busLevel()); await a.ende(); return o
  },
  /** Rechenzeit für 10 s Klang, 16 Spuren ohne und mit allen Effekten samt Hall und Echo */
  async last() {
    const messe = async (voll) => {
      const ctx = new OfflineAudioContext(2, 10 * SR, SR), b = new Buses(ctx, ctx.destination)
      for (let i = 0; i < 16; i++) { const s = new Strip(ctx, b.input(), { gainDb: -20, pan: 0, audible: true, effects: voll ? { ...ALLE, ...an("chorus") } : undefined }); s.send(voll ? { reverb: 0.3, echo: 0.3 } : {}, b.send, true); const o = new OscillatorNode(ctx, { type: "sawtooth", frequency: 110 + 20 * i }); o.connect(s.input); o.start() }
      const t = performance.now(); await ctx.startRendering(); return +((performance.now() - t) / 1000).toFixed(2)
    }
    return { ohne: await messe(false), mit: await messe(true) }
  },
}
window.bereit = true
