// Prüfseite für test_pads_browser.py: eigene Samples live und im Render. Alle Klänge entstehen hier.
import { freezeTrack } from "/frontend/engine/freeze"
import { renderOffline } from "/frontend/engine/offline"
import { decoder, SampleStore } from "/frontend/engine/samples"
import { both, loadBank, mono, muster, onset, pitch, rms, shift, spur, SR, wait } from "/audio_tools.js"
import { aufbau, einsaetze, lied, start, verklungen } from "/transport_page.js"

/** WAV, 16 Bit mono, aus einer Funktion der Zeit */
function wav(seconds, f, rate = SR) {
  const n = Math.round(seconds * rate), v = new DataView(new ArrayBuffer(44 + 2 * n)), text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, "RIFF"); v.setUint32(4, 36 + 2 * n, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, 2 * n, true)
  for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, 32767 * f(i / rate), true)
  return v.buffer
}
const ton = (hz) => (t) => 0.4 * Math.cos(2 * Math.PI * hz * t)
/** Drei Töne nacheinander, je 0,25 s: 440, 880, 1320 Hz */
const stufen = (t) => ton(440 * (1 + Math.min(2, Math.floor(t * 4))))(t)
const DATEIEN = { "stufen.wav": () => wav(0.75, stufen), "ton.wav": () => wav(0.8, ton(440)), "kurz.wav": () => wav(0.1, ton(990)), "lang.wav": () => wav(6, ton(440)),
  "kaputt.wav": () => new ArrayBuffer(500), "stunden.wav": () => wav(301, () => 0, 8000) }
const lager = () => {
  const gelesen = []
  const store = new SampleStore(async (q) => { gelesen.push(q); if (!DATEIEN[q]) throw new Error("404"); return DATEIEN[q]() }, decoder(SR))
  return Object.assign(store, { gelesen })
}
const pad = (source_rel, more = {}) => ({ source_rel, start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0, ...more })
const db = (x) => 20 * Math.log10(x || 1e-10)
/** Songstelle (Ticks bei 120 BPM) → Sekunden */
const TPS = 960, FELD = 1.2

/** Je Feld von 1,2 s eine Einstellung. In „gruppe“ und „ohne“ folgt nach 0,3 s der kurze Ton. */
const FELDER = {
  grund: [[0, 40]], ausschnitt: [[0, 41]], hoch: [[0, 42]], leiser: [[0, 43]], links: [[0, 44]], anschlag: [[0, 40, 64]],
  gruppe: [[0, 45], [0.3, 46]], ohne: [[0, 40], [0.3, 47]], regler: [[0, 40]],
}
const PADS = { 40: pad("ton.wav"), 41: pad("stufen.wav", { start_s: 0.25, end_s: 0.5 }), 42: pad("ton.wav", { tune: 12 }), 43: pad("ton.wav", { gain_db: -12 }),
  44: pad("ton.wav", { pan: -1 }), 45: pad("ton.wav", { choke: 1 }), 46: pad("kurz.wav", { choke: 1 }), 47: pad("kurz.wav", { choke: 2 }) }
function alles(more = {}) {
  const namen = Object.keys(FELDER), notes = namen.flatMap((n, i) => FELDER[n].map(([s, p, v = 127]) => [Math.round((i * FELD + s) * TPS), 60, p, v]))
  const ab = Math.round((namen.indexOf("regler") * FELD - 0.1) * TPS)
  const parts = [{ id: "b", pattern_id: "m", tick_start: 0, length: 12000, offset: 0, mute: false }]
  return lied([spur("a", "m", { drums: true }, { transpose: 7, pads: PADS, parts, ...more })], { m: muster(notes, [[ab, "cc", 7, 50], [ab, "cc", 10, 127]], 12000) })
}
const rendern = async (song, store, to) => { const b = await renderOffline(song, { from: 0, to, sampleRate: SR }, loadBank, undefined, store); return [b.getChannelData(0), b.getChannelData(1)] }
async function aufnehmen(song, store, sekunden, vorher) {
  const a = await aufbau(song, undefined, store)
  await vorher?.(a)
  const at = await start(a, 0)
  await a.bis(at + sekunden + 0.3)
  a.t.stop(); await wait(100)
  const aufnahme = a.rec.cut(at, sekunden)
  await a.ende()
  return aufnahme
}
function messen(t) {
  const m = mono(t), i = (s) => Math.round(s * SR)
  return Object.fromEntries(Object.keys(FELDER).map((n, k) => {
    const a = i(k * FELD), d = m.subarray(a, a + i(FELD)), still = i(FELD) - 1
    let ende = still; while (ende > 0 && Math.abs(d[ende]) < 0.002) ende--
    return [n, { einsatz: +(onset(m, a, a + i(0.2)) * 1000 - k * FELD * 1000).toFixed(2), dauer: +(ende / SR).toFixed(3), hz: +pitch(m, a + i(0.05)).toFixed(1),
      db: +db(both(t, a + i(0.05), a + i(0.2))).toFixed(2), seite: +(db(rms(t[0], a + i(0.05), a + i(0.2))) - db(rms(t[1], a + i(0.05), a + i(0.2)))).toFixed(1), rest: +db(both(t, a + i(0.45), a + i(0.7))).toFixed(1) }]
  }))
}

window.run = {
  /** Alle Einstellungen live, im Render und eingefroren, dazu die Verschiebung je Feld */
  async einstellungen(delay_ms) {
    const song = alles({ delay_ms }), store = lager(), s = FELD * 9
    const live = await aufnehmen(song, store, s), render = await rendern(song, store, s), eis = { ...song, tracks: [{ ...song.tracks[0], frozen: true }] }
    const klang = await freezeTrack(eis, eis.tracks[0], SR, loadBank, undefined, store)
    const zu = await aufnehmen(eis, store, s, (a) => a.t.setFrozen([klang]))
    const versatz = (x) => Object.keys(FELDER).map((_, k) => shift(mono(render), mono(x), Math.max(0, Math.round((k * FELD - 0.02) * SR)), Math.round(0.6 * SR)))
    return { live: messen(live), render: messen(render), versatz: versatz(live), eis: versatz(zu), gelesen: store.gelesen }
  },

  /** Langes Sample: Stopp, Springen, Spur löschen, anderer Song. Sekunden, bis es still ist */
  async still(womit) {
    const song = lied([{ ...spur("a", "m", { drums: true }, { pads: { 36: pad("lang.wav") } }) }, spur("b", null)], { m: muster([[0, 60, 36, 127]]) })
    const a = await aufbau(song, undefined, lager()), at = await start(a, 0)
    await a.bis(at + 0.6)
    const ruf = a.ctx.currentTime
    if (womit === "stop") a.t.stop()
    if (womit === "seek") a.t.seek(3840)
    if (womit === "loeschen") a.t.setSong({ ...song, tracks: [song.tracks[1]] })
    if (womit === "songwechsel") a.t.setSong({ ...song, id: "anders" })
    await a.bis(ruf + 1.4)
    const o = { vorher: db(both(a.rec.cut(ruf - 0.3, 0.2), 0, 8000)), still: verklungen(a.rec, ruf, 1.2) }
    await a.ende()
    return o
  },

  /** Loop von 1 s mit einem Sample von 6 s: jede Runde ein Anschlag, der Pegel wächst nicht */
  async loop() {
    const song = lied([spur("a", "m", { drums: true }, { pads: { 36: pad("lang.wav"), 37: pad("kurz.wav") } })], { m: muster([[0, 60, 36, 127]]), k: muster([[0, 60, 37, 127], [480, 60, 37, 127]]) })
    const kurz = { ...song, tracks: [{ ...song.tracks[0], parts: [{ ...song.tracks[0].parts[0], pattern_id: "k" }] }] }, loop = (a) => a.t.setLoop({ from: 0, to: 960 })
    const lang = await aufnehmen(song, lager(), 6, loop), schlag = await aufnehmen(kurz, lager(), 4, loop)
    return { runden: [0, 1, 2, 3, 4, 5].map((r) => +db(both(lang, Math.round((r + 0.5) * SR), Math.round((r + 0.9) * SR))).toFixed(2)), einsaetze: einsaetze(schlag).map((x) => +x.toFixed(4)) }
  },

  /** Eine Gruppe schneidet einen Klang ab, der nach dem Loop-Sprung schon ausblendet: größter Pegel in den 20 ms danach */
  async abschneiden() {
    const pads = { 36: pad("lang.wav", { choke: 1 }), 37: pad("kurz.wav", { choke: 1, gain_db: -60 }) }
    const t = await aufnehmen(lied([spur("a", "m", { drums: true }, { pads })], { m: muster([[192, 60, 37, 127], [480, 60, 36, 127]]) }), lager(), 1.5, (a) => a.t.setLoop({ from: 0, to: 960 }))
    const spitze = (von, bis) => mono(t).subarray(Math.round(von * SR), Math.round(bis * SR)).reduce((m, x) => Math.max(m, Math.abs(x)), 0)
    return { vorher: spitze(1.19, 1.2), danach: spitze(1.2, 1.22), still: spitze(1.21, 1.4) }
  },

  /** Unbrauchbare Dateien: Meldung und Klang aus dem Kit, das gute Sample daneben spielt */
  async ersatz(datei) {
    const song = lied([spur("a", "m", { drums: true }, { pads: { 36: pad(datei), 38: pad("kurz.wav") } })], { m: muster([[0, 240, 36, 127], [960, 240, 38, 127]]) })
    const ohne = { ...song, tracks: [{ ...song.tracks[0], pads: { 38: pad("kurz.wav") } }] }, fehler = [], store = lager()
    const ist = await aufnehmen(song, store, 2, (a) => { a.t.subscribe((e) => e.type === "error" && fehler.push(e.error.code)) })
    const eis = await freezeTrack(song, song.tracks[0], SR, loadBank, undefined, store).then(() => null, (e) => e.code)
    return { fehler, eis, kit: shift(mono(await rendern(ohne, store, 2)), mono(ist), 0, Math.round(0.4 * SR)), hz: pitch(mono(ist), Math.round(1.02 * SR)) }
  },

  /** Vorhören im Stillstand: Sample, zweites Mal bricht das erste ab, Rest an die Klangbank */
  async vorhoeren() {
    const song = lied([spur("a", "m", { drums: true }, { pads: { 36: pad("lang.wav") } })], { m: muster([]) }), a = await aufbau(song, undefined, lager())
    await a.t.loaded()
    const at = a.ctx.currentTime, rest = a.t.audition("a", [36, 38], 127)
    await a.bis(at + 0.6); a.t.audition("a", [36], 127); await a.bis(at + 1.2)
    const t = a.rec.cut(at, 1.1), o = { rest, hz: pitch(mono(t), Math.round(0.2 * SR)), db: [0.2, 0.8].map((s) => db(both(t, Math.round(s * SR), Math.round((s + 0.2) * SR)))) }
    a.t.stop(); const ruf = a.ctx.currentTime; await a.bis(ruf + 0.8)
    o.still = verklungen(a.rec, ruf, 0.6)
    await a.ende()
    return o
  },
  /** Zeit zum Rechnen mit vielen Anschlägen */
  async viele() {
    const song = lied([{ ...spur("a", "m", { drums: true }, { pads: { 36: pad("ton.wav") } }), parts: [{ id: "b", pattern_id: "m", tick_start: 0, length: 57600, offset: 0, mute: false }] }], { m: muster(Array.from({ length: 1920 }, (_, i) => [i * 30, 20, 36, 90]), [], 57600) })
    const store = lager(); await store.load(song); await loadBank("builtin")
    const t0 = performance.now(), t = await rendern(song, store, 60)
    return { ms: Math.round(performance.now() - t0), spaet: db(both(t, 58 * SR, 59 * SR)) }
  },
}
window.bereit = true
