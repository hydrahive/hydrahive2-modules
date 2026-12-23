// Prüfseite für test_freeze_browser.py: Einfrieren rechnen, abspielen und messen.
import { freezeTrack, renderBytes } from "/frontend/engine/freeze"
import { both, loadBank, mono, muster, onset, renderSong, rms, shift, SR, spur, wait } from "/audio_tools.js"
import { aufbau, lied, start, verklungen } from "/transport_page.js"

const PROGRAMME = [0, 33, 48, 16, 24, 40, 56, 61, 65, 73, 80, 88, 11, 52, 4]
const DAUER = 270
/** Stück von 4,5 Minuten bei 120 BPM ohne lange Pausen, je Spur gut fünf Noten je Sekunde: der ungünstigste Fall */
export function langesLied(n) {
  const length = DAUER * 960, patterns = {}
  const tracks = Array.from({ length: n }, (_, k) => {
    patterns[`m${k}`] = muster(Array.from({ length: DAUER * 5 }, (_, i) => [i * 192, 180, 40 + ((i * 7 + k) % 36), 90]), [], length)
    const s = spur(`s${k}`, `m${k}`, k % 16 === 15 ? { drums: true } : { program: PROGRAMME[k % 16] }, { frozen: true })
    s.parts[0].length = length
    return s
  })
  return lied(tracks, patterns)
}

const TPS = 960
const eis = (song) => ({ ...song, tracks: song.tracks.map((t) => ({ ...t, frozen: true })) })
const rechnen = (song) => Promise.all(song.tracks.filter((t) => t.frozen).map((t) => freezeTrack(song, t, SR, loadBank)))
const db = (x) => 20 * Math.log10(x)
/** Alle halbe Sekunde eine Note, reihum auf Orgel, Bass, Schlagzeug und Klavier, mit Reglern, Versatz und Kanalzug */
function gemischt() {
  const reihe = (k, toene) => toene.map((p, i) => [(i * 4 + k) * 480, 300, p, 100])
  return lied([
    spur("orgel", "a", { program: 16 }, { gain_db: -6, pan: -0.5 }), spur("bass", "b", { program: 33 }, { delay_ms: 40, transpose: 2 }),
    spur("schlag", "c", { drums: true }, { pan: 0.4, gain_db: -3 }), spur("klavier", "d", {}, { velocity_offset: -10, delay_ms: -30 }),
  ], { a: muster(reihe(0, [60, 67]), [[0, "cc", 7, 90]]), b: muster(reihe(1, [36, 43])), c: muster(reihe(2, [38, 42])),
    d: muster(reihe(3, [72, 64]), [[0, "bend", 9000]]) })
}
/** Nimmt den Song auf. `vorher` bekommt den Aufbau vor dem Start. */
async function aufnehmen(song, sekunden, { ab = 0, vorher, mitten } = {}) {
  const a = await aufbau(song)
  a.t.setFrozen(await rechnen(song))
  let noten = 0
  const echt = a.engine.noteOn.bind(a.engine)
  a.engine.noteOn = (...x) => { noten++; echt(...x) }
  vorher?.(a)
  const at = await start(a, ab)
  await mitten?.(a, at)
  await a.bis(at + sekunden + 0.3)
  a.t.stop(); await wait(100)
  const ton = a.rec.cut(at, sekunden)
  await a.ende()
  return { ton, noten }
}

window.run = {
  /** Eingefroren gegen Synthesizer und gegen den Render, je Note */
  async vergleich(ab) {
    const song = gemischt(), s = 4 - ab / TPS
    const offen = await aufnehmen(song, s, { ab }), zu = await aufnehmen(eis(song), s, { ab })
    const render = await renderSong(song, ab / TPS, 4)
    const versatz = [0, 40, 0, -30], [o, z, r] = [offen.ton, zu.ton, render].map(mono), noten = []
    for (let i = ab / 480; i < 8; i++) {
      const a = Math.max(0, Math.round((i * 0.5 - ab / TPS + versatz[i % 4] / 1000) * SR)), n = Math.round(0.3 * SR)
      const pegel = (t) => db(both(t, a, a + n)), seite = (t) => db(rms(t[0], a, a + n) / rms(t[1], a, a + n))
      noten.push({ i, soll: a / SR, einsatz: [o, z].map((d) => +((onset(d, a, a + n) - a / SR) * 1000).toFixed(2)), ms: shift(o, z, a, n).ms,
        gleich: shift(r, z, a, n).gleich, msRender: shift(r, z, a, n).ms, db: pegel(zu.ton) - pegel(offen.ton), seite: seite(zu.ton) - seite(offen.ton) })
    }
    return { noten, gesendet: [offen.noten, zu.noten] }
  },

  /** Durchgehender Ton über den Loop-Punkt: kleinster Pegel dort zum Pegel im Ton, dazu der Takt der Durchgänge */
  async loop() {
    const lang = eis(lied([spur("a", "m", { program: 16 })], { m: muster([[0, 6000, 69, 110]]) }))
    const d = mono((await aufnehmen(lang, 3.4, { ab: 960, vorher: (a) => a.t.setLoop({ from: 960, to: 1920 }) })).ton), n = Math.round(0.005 * SR)
    const mitte = rms(d, Math.round(0.3 * SR), Math.round(0.7 * SR))
    const luecke = [1, 2, 3].map((p) => { let min = 9; for (let s = p - 0.05; s < p + 0.05; s += 0.001) min = Math.min(min, rms(d, Math.round(s * SR), Math.round(s * SR) + n)); return min / mitte })
    const kurz = eis(lied([spur("a", "m", { program: 16 })], { m: muster([0, 240, 480, 720].map((k, i) => [960 + k, 90, 72 + i * 2, 110])) }))
    const e = mono((await aufnehmen(kurz, 4.4, { ab: 960, vorher: (a) => a.t.setLoop({ from: 960, to: 1920 }) })).ton)
    return { luecke, versatz: [1, 2, 3].map((p) => shift(e, e.subarray(p * SR), 0, Math.round(0.9 * SR))) }
  },

  /** Springen im Lauf, danach Stopp oder Panik mitten im Ton */
  async springen(womit) {
    const song = eis(lied([spur("a", "m", { program: 16 })], { m: muster([[0, 2400, 57, 110], [2880, 4000, 76, 110]]) }))
    const a = await aufbau(song)
    a.t.setFrozen(await rechnen(song))
    const at = await start(a, 0)
    await a.bis(at + 0.6)
    const sprung = a.ctx.currentTime
    a.t.seek(2880)
    await a.bis(sprung + 1)
    const gelesen = a.ctx.currentTime, position = a.t.position(), soll = await renderSong(song, 3, 4), ruf = a.ctx.currentTime
    a.t[womit]()
    await a.bis(ruf + 1.5)
    const neu = gelesen - (position - 2880) / TPS, ton = mono(a.rec.cut(neu, 0.8))
    const o = { neu: neu - sprung, lage: shift(mono(soll), ton, 2000, Math.round(0.5 * SR)), still: verklungen(a.rec, ruf, 1.2), state: a.t.state(),
      vorher: both(a.rec.cut(ruf - 0.3, 0.2), 0, 8000) }
    await a.ende()
    return o
  },

  /** Lautstärke, Panorama, Stumm und Solo wirken weiter, in dB zur Stelle davor */
  async kanalzug() {
    const song = eis(lied([spur("a", "m", { program: 16 }), spur("b", null)], { m: muster([[0, 7600, 69, 110]]) })), marken = []
    const mit = (more, b = {}) => ({ ...song, tracks: [{ ...song.tracks[0], ...more }, { ...song.tracks[1], ...b }] })
    const { ton } = await aufnehmen(song, 5.4, { mitten: async (a, at) => {
      await a.bis(at + 0.8)
      for (const s of [mit({ gain_db: -12 }), mit({ pan: -1 }), mit({ mute: true }), mit({}, { solo: true }), song]) {
        marken.push(a.ctx.currentTime - at); a.t.setSong(s); await wait(800)
      }
    } })
    // Die Orgel schwebt: Bezug ist der Render an derselben Stelle
    const soll = await renderSong(song, 0, 5.4), pegel = (t, s) => t.map((d) => rms(d, Math.round(s * SR), Math.round((s + 0.4) * SR)))
    return { stufen: marken.map((m) => pegel(ton, m + 0.25).map((x, k) => db(x / pegel(soll, m + 0.25)[k] || 1e-9))) }
  },

  /** Im Lauf auftauen, einfrieren und das Tempo ändern: ohne Klang spielt der Synthesizer, nichts fällt aus. */
  async wechsel() {
    const noten = Array.from({ length: 32 }, (_, i) => [i * 240, 200, 60 + (i % 5) * 3, 110])
    const offen = lied([spur("a", "m", { program: 16 })], { m: muster(noten) }), zu = eis(offen), schnell = { ...zu, tempo_map: [{ tick: 0, bpm: 180 }] }
    const a = await aufbau(zu), klang = await rechnen(zu), neu = await rechnen(schnell)
    a.t.setFrozen(klang)
    let gesendet = 0
    const echt = a.engine.noteOn.bind(a.engine), stand = []
    a.engine.noteOn = (...x) => { gesendet++; echt(...x) }
    const at = await start(a, 0), merke = () => { stand.push(gesendet); gesendet = 0 }
    await a.bis(at + 1); merke(); a.t.setSong(offen)
    await a.bis(at + 2); merke(); a.t.setSong(zu)
    await a.bis(at + 3); merke(); a.t.setSong(schnell); const t = a.ctx.currentTime
    await a.bis(at + 4); merke(); a.t.setFrozen(neu)
    await a.bis(at + 5); merke()
    const ende = a.ctx.currentTime, tick = a.t.position()
    a.t.stop(); await wait(100)
    const d = mono(a.rec.cut(at, 4.9)), fenster = []
    for (let s = 0.05; s < 4.8; s += 0.3) fenster.push(db(rms(d, Math.round(s * SR), Math.round((s + 0.3) * SR))))
    const soll = mono(await renderSong(schnell, (tick - 960) / 1440, tick / 1440)), ist = mono(a.rec.cut(ende - 960 / 1440, 960 / 1440))
    await a.ende()
    return { stand, fenster: fenster.map((x) => +x.toFixed(1)), lage: shift(soll, ist, 2000, Math.round(0.5 * SR)), wechsel: t - at }
  },

  /** Rechnet die Spuren nacheinander und behält sie. */
  async messen(n) {
    const song = langesLied(n), ms = []
    await loadBank("builtin")
    window.behalten = []
    for (const track of song.tracks) {
      const t0 = performance.now()
      behalten.push(await freezeTrack(song, track, SR, loadBank))
      ms.push(Math.round(performance.now() - t0))
    }
    await wait(500)
    return { n, ms, mb: behalten.map((s) => +(s.bytes / 1e6).toFixed(1)), kanaele: behalten.map((s) => s.pieces[0].buffer.numberOfChannels), roh: +(renderBytes(song, song.tracks[0], SR) / 1e6).toFixed(1) }
  },
}
window.bereit = true
