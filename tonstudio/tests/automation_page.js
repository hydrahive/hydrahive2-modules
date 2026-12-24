// Prüfseite für test_automation_browser.py: Automations-Kurven am gemessenen Ton gegen `valueAt`. Der Dauerton geht direkt in
// den Kanalzug und klingt deshalb auch nach Sprung und Stopp weiter.
import { tempoClock } from "/frontend/core/time"
import { valueAt } from "/frontend/edit/automationLine"
import { DEFAULTS } from "/frontend/edit/effectModel"
import { AUTOMATION } from "/frontend/edit/automationModel"
import { Buses } from "/frontend/engine/buses"
import { freezeTrack } from "/frontend/engine/freeze"
import { renderOffline } from "/frontend/engine/offline"
import { planCurves } from "/frontend/engine/offlineCurves"
import { Strip } from "/frontend/engine/strip"
import { loadBank, muster, recorder, rms, spur, SR, wait } from "/audio_tools.js"
import { audio, lager } from "/mix_page.js"
import { aufbau, lied, start } from "/transport_page.js"

const HZ = 1000, AMP = 0.2
const db = (x) => 20 * Math.log10(x || 1e-10), rund = (x) => +x.toFixed(2)
export const kurve = (param, ...punkte) => ({ param, on: true, points: punkte.map(([tick, value, hold]) => ({ tick, value, ...(hold && { hold: true }) })) })
const spurMit = (automation, more) => audio({ automation, ...more })
/** Effektivwert in 6 ms um eine Stelle, in dB bezogen auf den Ton ohne Kanalzug */
const pegel = (d, t) => db(rms(d, Math.round((t - 0.003) * SR), Math.round((t + 0.003) * SR)) / (AMP * Math.SQRT1_2))
/** Der Mono-Ton liegt in der Mitte auf jeder Seite 3 dB tiefer. */
const mitte = (d, t) => pegel(d, t) + 3.01
const panorama = ([l, r], t) => (Math.atan2(10 ** (pegel(r, t) / 20), 10 ** (pegel(l, t) / 20)) * 4) / Math.PI - 1
/** Größte Abweichung vom reinen Ton: verrät Knacken */
const sprung = (d, a, b) => { const c = 2 * Math.cos((2 * Math.PI * HZ) / SR); let m = 0; for (let i = Math.round(a * SR) + 2; i < b * SR; i++) m = Math.max(m, Math.abs(d[i] - c * d[i - 1] + d[i - 2])); return m }
const tiefpass = (freq) => { const m = new Float32Array(1); new BiquadFilterNode(new OfflineAudioContext(1, 1, SR), { type: "lowpass", frequency: freq, Q: 20 * Math.log10(0.71) }).getFrequencyResponse(new Float32Array([HZ]), m, new Float32Array(1)); return db(m[0]) }

/** Transport mit Dauerton in Spur „a“. `send`: hört den Eingang von Hall oder Echo ab statt der Summe */
async function buehne(song, { send, loop, von = 0, offen = true } = {}) {
  const a = await aufbau(song); await a.t.loaded(); a.t.setOpenEnd(offen); if (loop) a.t.setLoop(loop)
  const rec = send ? await recorder(a.ctx, a.engine.send(send)) : a.rec, o = new OscillatorNode(a.ctx, { frequency: HZ }), g = new GainNode(a.ctx, { gain: AMP })
  o.connect(g).connect(a.t.audio.input("a")); o.start(); await wait(100)
  const at = await start(a, von)
  // `start` rechnet mit 120 BPM, hier zählt die Uhrzeit des ersten Tons aus der Zeitachse.
  const beginn = a.t.timeline.start
  return { ...a, rec, at: Number.isFinite(beginn) ? beginn : at, schnitt: (t, s) => rec.cut(beginn + t, s) }
}
const lang = (tracks, more) => lied(tracks, {}, more)
const GAIN = kurve("gain_db", [0, -30], [960, 0], [1920, -12, true], [2400, -24], [2880, 6])
const TEMPO = [{ tick: 0, bpm: 60, ramp: true }, { tick: 1920, bpm: 180 }]
/** Messstellen alle 0,1 s, nicht auf einem Sprung */
const stellen = (n, meide = []) => Array.from({ length: n }, (_, i) => 0.05 + i * 0.1).filter((t) => !meide.some((x) => t > x - 0.01 && t < x + 0.03))

window.run = {
  /** Verlauf ab einer Stelle: Soll aus valueAt, Ist am Ton */
  async verlauf(fall, von = 0) {
    const karte = fall === "tempo" ? TEMPO : [{ tick: 0, bpm: 120 }], clock = tempoClock(karte), c = {
      gain: GAIN, tempo: GAIN, pan: kurve("pan", [0, -1], [1440, 1], [2400, -0.5, true], [2640, 0.5]), filter: kurve("effects.filter.freq", [0, 200], [1440, 8000], [2400, 400]),
      "sends.echo": kurve("sends.echo", [0, 0], [960, 1], [1920, 0.25]), aus: { ...GAIN, on: false }, summe: GAIN, gruppe: GAIN, anteil_gruppe: kurve("sends.echo", [0, 0.1], [1920, 1]),
    }[fall]
    const gruppen = [{ id: "g", name: "", color: null, mute: false, solo: false, automation: [GAIN] }], drin = fall === "gruppe" || fall === "anteil_gruppe"
    const s = lang([spurMit(fall === "summe" || fall === "gruppe" ? [] : [c], { gain_db: fall === "aus" ? -9 : 0, ...(drin && { group: "g" }), ...(fall === "filter" && { effects: { filter: { ...DEFAULTS.filter, on: true } } }) })],
      { tempo_map: karte, ...(drin && { groups: gruppen }), ...(fall === "summe" && { master: { gain_db: 5, loudness_lufs: -14, automation: [GAIN] } }) })
    const a = await buehne(s, { von, send: fall === "sends.echo" || fall === "anteil_gruppe" ? "echo" : undefined }), dauer = 3
    await a.bis(a.at + dauer + 0.1); a.t.stop(); await wait(100)
    const d = a.schnitt(0, dauer), anfang = clock.toSeconds(von), wert = (k, t) => valueAt(k.points, clock.toTicks(anfang + t), k.param)
    const soll = (t) => ({ pan: () => wert(c, t), filter: () => tiefpass(wert(c, t)), "sends.echo": () => db(wert(c, t)), aus: () => -9, anteil_gruppe: () => db(wert(c, t)) + wert(GAIN, t) }[fall] ?? (() => wert(c, t)))()
    const ist = (t) => (fall === "pan" ? panorama(d, t) : mitte(d[0], t)), wo = stellen(dauer * 10 - 1, [2400, 2640].map((tick) => clock.toSeconds(tick) - anfang))
    const o = { t: wo.map(rund), soll: wo.map((t) => rund(soll(t))), ist: wo.map((t) => rund(ist(t))), fehlt: a.rec.missing() }; await a.ende(); return o
  },
  /** Loop, Sprung und Eingriffe im Lauf. Danach Stopp: Der Regler steht auf −9 dB. */
  async lauf(fall) {
    const mit = (c, more) => lang([spurMit([c], { gain_db: -9, ...more })]), k = kurve("gain_db", [0, -24], [1920, 0]), neu = kurve("gain_db", [0, 0], [1920, -24]), an = (c, t) => valueAt(c.points, t * 960, "gain_db")
    const a = await buehne(mit(k), { ...(fall === "loop" && { loop: { from: 480, to: 960 } }) }), jetzt = () => a.ctx.currentTime - a.at; let gilt = (t) => an(k, t), wo = []
    if (fall === "loop") { gilt = (t) => an(k, t < 1 ? t : 0.5 + (t % 0.5)); wo = [0.2, 0.7, 0.95, 1.05, 1.25, 1.45, 1.55, 1.75]; await a.bis(a.at + 1.9) }
    if (fall === "sprung") { await a.bis(a.at + 0.5); a.t.seek(1440); const ab = a.t.timeline.start - a.at; gilt = (t) => an(k, t < 0.5 ? t : 1.5 + t - ab); wo = [0.2, 0.45, ab + 0.05, ab + 0.2, ab + 0.7]; await a.bis(a.at + ab + 1) }
    if (fall === "drehen") { for (const [i, gain_db] of [-3, -40, 12, -9].entries()) { await a.bis(a.at + 0.3 + i * 0.3); a.t.setSong(mit(k, { gain_db, pan: 0.001 * i, sends: { echo: 0.001 * i } })) } wo = stellen(15); await a.bis(a.at + 1.6) }
    if (fall === "kurve") { await a.bis(a.at + 0.6); a.t.setSong(mit(neu)); const w = jetzt(); gilt = (t) => an(t < w ? k : neu, t); wo = [0.3, 0.55, w + 0.05, w + 0.3, w + 0.8]; await a.bis(a.at + w + 1) }
    if (fall === "schalten") { await a.bis(a.at + 0.6); a.t.setSong(mit({ ...k, on: false })); const w = jetzt(); await a.bis(a.at + w + 0.5); a.t.setSong(mit(k)); const z = jetzt(); gilt = (t) => (t > w && t < z ? -9 : an(k, t)); wo = [0.3, 0.55, w + 0.05, w + 0.4, z + 0.05, z + 0.4]; await a.bis(a.at + z + 0.6) }
    const ende = jetzt(); a.t.stop(); await wait(500)
    const [d] = a.schnitt(0, ende + 0.4), o = { t: wo.map(rund), soll: wo.map((t) => rund(gilt(t))), ist: wo.map((t) => rund(mitte(d, t))), nachStopp: rund(mitte(d, ende + 0.2)), knacken: sprung(d, 0.05, ende + 0.35), fehlt: a.rec.missing() }
    await a.ende(); return o
  },
}
const PAD = { source_rel: "ton.wav", start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 }
const EFFEKTE = Object.fromEntries(Object.entries(DEFAULTS).map(([name, v]) => [name, { ...v, on: true }]))
/** Alles auf einmal: Lautstärke, Panorama, Anteil, Filter und Verzerrung an der Spur, dazu Gruppe und Summe */
const VOLL = [kurve("gain_db", [0, -12], [1920, 0]), kurve("pan", [0, -0.8], [960, 0.8], [1920, 0]), kurve("sends.reverb", [0, 0], [1920, 0.8]), kurve("effects.filter.freq", [0, 300], [1440, 6000]), kurve("effects.distortion.drive_db", [0, 0], [1920, 30])]
/** `ton`: Tick, an dem der Dauerton beginnt. Laufende Töne holt ein Einstieg mitten im Song nicht nach, eingefrorene schon. */
function voll(frozen, ton = 0, karte = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 90, ramp: true }, { tick: 2400, bpm: 150 }]) {
  const teile = [{ id: "b", pattern_id: "m", tick_start: 0, length: 5760, offset: 0, mute: false }], effects = { filter: { ...DEFAULTS.filter, on: true }, distortion: { ...DEFAULTS.distortion, on: true } }
  return lied([spur("a", "m", {}, { parts: teile, pads: { 69: PAD }, group: "g", effects, automation: VOLL, ...(frozen && { frozen }) })], { m: muster([[ton, 5700 - ton, 69, 110]], [], 5760) },
    { tempo_map: karte, groups: [{ id: "g", name: "", color: null, mute: false, solo: false, automation: [kurve("gain_db", [0, 0], [1920, -9])] }], master: { gain_db: 0, loudness_lufs: -14, automation: [kurve("gain_db", [0, -6], [1200, 0, true], [2000, -3])] } })
}
Object.assign(window.run, {
  /** Filterkurve bei ausgeschaltetem Filter, der erst im Lauf angeht und wieder ausgeht */
  async effekt() {
    const c = kurve("effects.filter.freq", [0, 200], [1920, 2000]), mit = (on) => lang([spurMit([c], { effects: { filter: { ...DEFAULTS.filter, on } } })]), a = await buehne(mit(false)), jetzt = () => a.ctx.currentTime - a.at
    await a.bis(a.at + 0.5); a.t.setSong(mit(true)); const an = jetzt(); await a.bis(a.at + an + 0.8); a.t.setSong(mit(false)); const aus = jetzt(); await a.bis(a.at + aus + 0.4); a.t.stop(); await wait(100)
    const wo = [0.2, 0.45, an + 0.1, an + 0.4, an + 0.75, aus + 0.1, aus + 0.3], [d] = a.schnitt(0, aus + 0.4), soll = (t) => (t > an && t < aus ? tiefpass(valueAt(c.points, t * 960, c.param)) : 0)
    const o = { t: wo.map(rund), soll: wo.map((t) => rund(soll(t))), ist: wo.map((t) => rund(mitte(d, t))), fehlt: a.rec.missing() }; await a.ende(); return o
  },
  /** Die Kette entsteht im Lauf neu, während eine Kurve den Filter zuhält. Der Regler selbst steht weit offen. */
  async umbau(fall) {
    const c = kurve("effects.filter.freq", [0, 100]), mit = (eq, type) => lang([spurMit([c], { effects: { filter: { ...DEFAULTS.filter, on: true, freq: 8000, type }, eq: { ...DEFAULTS.eq, on: eq } } })])
    const a = await buehne(mit(fall === "aus", "lowpass")); await a.bis(a.at + 0.6); a.t.setSong(mit(fall === "ein", fall === "art" ? "bandpass" : "lowpass"))
    const w = a.ctx.currentTime - a.at; await a.bis(a.at + w + 0.5); a.t.stop(); await wait(100)
    const [d] = a.schnitt(0, w + 0.4); let spitze = -200; for (let t = w - 0.05; t < w + 0.25; t += 0.002) spitze = Math.max(spitze, mitte(d, t))
    const o = { vorher: rund(mitte(d, 0.4)), spitze: rund(spitze), nachher: rund(mitte(d, w + 0.35)), fehlt: a.rec.missing() }; await a.ende(); return o
  },
  /** Der Clip endet nach 1 s, die Ausblendung läuft bis 3 s weiter. */
  async ende() {
    const c = kurve("gain_db", [0, 0], [960, 0], [2880, -40], [9600, -40]), clip = { id: "c", source_rel: "leer.wav", t_start: 0, src_start: 0, src_end: 1, gain_db: -60, fade_in: 0, fade_out: 0 }
    const a = await buehne(lang([spurMit([c], { clips: [clip] })]), { offen: false }); await a.bis(a.at + 3.6); const steht = a.t.state(); a.t.stop(); await wait(100)
    const [d] = a.schnitt(0, 3.5), wo = [0.5, 0.9, 1.3, 1.8, 2.3, 2.8, 3.3], o = { ist: wo.map((t) => rund(mitte(d, t))), soll: wo.map((t) => rund(valueAt(c.points, t * 960, c.param))), steht, fehlt: a.rec.missing() }; await a.ende(); return o
  },
  /** Wiedergabe gegen Render, auch mitten im Song und mit eingefrorener Spur */
  async wege(von, eis) {
    const ton = eis ? 0 : von
    // Beginnt der Render früher als die Wiedergabe, brächte er schon Hall mit.
    const bau = (gefroren) => { const x = voll(gefroren, ton); return eis && von > 0 ? { ...x, tracks: [{ ...x.tracks[0], automation: VOLL.filter((c) => c.param !== "sends.reverb") }] } : x }, s = bau(eis), store = lager(), a = await aufbau(s, undefined, store), clock = tempoClock(s.tempo_map), ab = clock.toSeconds(von), out = {}
    if (eis) a.t.setFrozen([await freezeTrack(s, s.tracks[0], SR, loadBank, undefined, store)])
    await a.t.loaded(); await a.t.play(von); const at = a.t.timeline.start; await a.bis(at + 2.2); a.t.stop(); await wait(100)
    const vor = eis ? ab : 0, r = await renderOffline(bau(false), { from: ab - vor, to: ab + 2, sampleRate: SR }, loadBank, undefined, store), n = Math.round(vor * SR), wo = stellen(19, [clock.toSeconds(2000) - ab])
    for (const [name, d] of [["live", a.rec.cut(at, 2)], ["render", [r.getChannelData(0).subarray(n), r.getChannelData(1).subarray(n)]]]) out[name] = wo.flatMap((t) => d.map((x) => rund(db(rms(x, Math.round((t - 0.01) * SR), Math.round((t + 0.01) * SR))))))
    out.fehlt = a.rec.missing(); await a.ende(); return out
  },
  /** Jeder Regler: Kurve auf einem festen Wert klingt genau wie der Regler auf diesem Wert, und anders als seine Grundstellung */
  async regler() {
    const klang = async (param, wert, alsKurve) => {
      const ctx = new OfflineAudioContext(2, SR, SR), [bereich, name, ...feld] = param.split("."), effects = structuredClone(EFFEKTE), sends = {}, s = { gain_db: 0, pan: 0 }
      if (!alsKurve) { if (bereich === "sends") sends[name] = wert; else if (bereich === "effects") feld.reduce((o, f, i) => (i === feld.length - 1 ? (o[f] = wert) : o[f]), effects[name]); else s[param] = wert }
      // Damit Güte, Frequenz und Nachregeln im EQ etwas zu tun haben, hebt jedes Band an.
      for (const band of ["low", "low_mid", "high_mid", "high"]) if (param !== `effects.eq.${band}.gain_db`) effects.eq[band].gain_db = 6
      const b = new Buses(ctx, ctx.destination), z = new Strip(ctx, b.input(), { gainDb: s.gain_db, pan: s.pan, audible: true, effects }); z.send(sends, b.send, true)
      if (alsKurve) planCurves(ctx, { ...lang([spurMit([kurve(param, [0, wert])])]) }, () => z, 0, 1)
      for (const [f, v, stop] of [[110, 0.5, 1], [450, 0.2, 1], [2400, 0.15, 0.4], [7000, 0.1, 1]]) { const o = new OscillatorNode(ctx, { frequency: f, type: "sawtooth" }), g = new GainNode(ctx, { gain: v }); o.connect(g).connect(z.input); o.start(); o.stop(stop) }
      const out = await ctx.startRendering(); return [out.getChannelData(0), out.getChannelData(1)]
    }
    const anders = (a, b) => { let e = 0, g = 0; for (const s of [0, 1]) for (let i = Math.round(0.1 * SR); i < SR; i++) { e += (a[s][i] - b[s][i]) ** 2; g += b[s][i] ** 2 } return rund(10 * Math.log10((e + 1e-20) / (g + 1e-20))) }, out = {}
    for (const [param, [min, max]] of Object.entries(AUTOMATION)) {
      const wert = min > 0 ? min * (max / min) ** 0.7 : min + (max - min) * 0.7, hand = await klang(param, wert, false)
      out[param] = [anders(await klang(param, wert, true), hand), anders(await klang("gain_db", 0, false), hand)]
    }
    return { out }
  },
  /** Eingefroren wird ohne Kurven, eine andere Kurve macht den Klang nicht ungültig. */
  async eis() {
    const { isCurrent } = await import("/frontend/engine/freeze"), s = voll(true), ohne = { ...s, tracks: [{ ...s.tracks[0], automation: [] }], master: { gain_db: 0, loudness_lufs: -14 } }, store = lager()
    const [mit, frei] = [await freezeTrack(s, s.tracks[0], SR, loadBank, undefined, store), await freezeTrack(ohne, ohne.tracks[0], SR, loadBank, undefined, store)]
    let d = 0; const [x, y] = [mit, frei].map((k) => k.pieces[0].buffer.getChannelData(0)); for (let i = 0; i < x.length; i++) d = Math.max(d, Math.abs(x[i] - y[i]))
    return { abweichung: d, laenge: x.length === y.length, gueltig: isCurrent(mit, ohne) }
  },
  /** 50.000 Punkte, 5 Kurven: 60 s Render, und wie lange ein Planen in der Wiedergabe dauert */
  async last() {
    const params = ["gain_db", "pan", "sends.reverb", "sends.echo", "effects.filter.freq"], viele = (an) => params.map((p) => ({ param: p, on: an, points: Array.from({ length: 10000 }, (_, i) => ({ tick: i * 10, value: p === "effects.filter.freq" ? 500 + (i % 100) * 20 : 0.2 + (i % 50) / 100 })) }))
    const song = (an) => { const s = voll(false); return { ...s, tracks: [{ ...s.tracks[0], automation: viele(an) }] } }, zeit = async (an) => { const t = performance.now(); await renderOffline(song(an), { from: 0, to: 60, sampleRate: SR }, loadBank, undefined, lager()); return rund((performance.now() - t) / 1000) }
    await zeit(false); const ohne = await zeit(false), mit = await zeit(true), a = await aufbau(song(true), undefined, lager()); await a.t.loaded()
    const { automation } = a.t, plan = automation.plan.bind(automation), dauer = []; automation.plan = (l, g) => { const t = performance.now(); plan(l, g); dauer.push(performance.now() - t) }
    await a.t.play(0); await a.bis(a.t.timeline.start + 2); a.t.stop(); const o = { ohne, mit, planen: rund(dauer.reduce((x, y) => x + y, 0) / dauer.length), laengstes: rund(Math.max(...dauer)), spaet: a.t.stats.late }; await a.ende(); return o
  },
})
window.bereit = true
