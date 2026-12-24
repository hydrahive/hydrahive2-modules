// Prüfseite für test_automation_browser.py: Automations-Kurven am gemessenen Ton gegen `valueAt`. Der Dauerton geht direkt in
// den Kanalzug und klingt deshalb auch nach Sprung und Stopp weiter.
import { tempoClock } from "/frontend/core/time"
import { valueAt } from "/frontend/edit/automationLine"
import { DEFAULTS } from "/frontend/edit/effectModel"
import { recorder, rms, SR, wait } from "/audio_tools.js"
import { audio } from "/mix_page.js"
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
async function buehne(song, { send, loop, von = 0 } = {}) {
  const a = await aufbau(song); await a.t.loaded(); a.t.setOpenEnd(true); if (loop) a.t.setLoop(loop)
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
window.bereit = true
