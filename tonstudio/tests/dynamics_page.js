// Prüfseite für test_dynamics_browser.py: Seitenkette gemessen, Wiedergabe gegen Render. Alle Klänge entstehen hier.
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

window.run = {
  async kette(fall) {
    const s = song(fall), store = lager(), a = await aufbau(s, undefined, store); await a.t.loaded()
    const at = await start(a, 0); await a.bis(at + 2.1); a.t.stop(); await wait(100)
    const live = verlauf(a.rec.cut(at, 2)[0]), fehlt = a.rec.missing(); await a.ende()
    return { live, render: verlauf((await renderOffline(s, { from: 0, to: 2, sampleRate: SR }, loadBank, undefined, store)).getChannelData(0)), fehlt }
  },
}
window.bereit = true
