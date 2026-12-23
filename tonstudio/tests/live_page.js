// Prüfseite für test_transport_browser.py: ändert den Song im Lauf und misst an der Aufnahme, wann es zu hören ist.
import { EIGEN, mono, muster, pitch, renderSong, rms, shift, spur, SR, wait } from "/audio_tools.js"
import { aufbau, einsaetze, lied, start, verklungen } from "/transport_page.js"

const ORGEL = { program: 16 }
const LINKS = { pan: -1 }, RECHTS = { pan: 1 }
const halten = (ton) => muster([[0, 7600, ton, 100]])
const schlaege = (ton, abstand, dauer = 100, events = []) =>
  muster(Array.from({ length: Math.floor(7680 / abstand) }, (_, i) => [i * abstand, dauer, ton, 100]), events)
const db = (a, b) => 20 * Math.log10(a / b)

/** Spielt `vorher`, setzt nach `s` Sekunden `nachher` und nimmt noch `rest` Sekunden auf. */
async function wechsel(vorher, nachher, s = 1, rest = 1, loop = null) {
  const a = await aufbau(vorher)
  a.t.setLoop(loop)
  const at = await start(a, 0)
  await a.bis(at + s)
  const ruf = a.ctx.currentTime
  a.t.setSong(typeof nachher === "function" ? nachher(a.t.position()) : nachher)
  await a.bis(ruf + rest)
  return { ...a, at, ruf }
}
/** Pegel in 20-ms-Fenstern */
const FENSTER = 882
const verlauf = (d) => Array.from({ length: Math.floor(d.length / FENSTER) }, (_, i) => rms(d, i * FENSTER, (i + 1) * FENSTER))
async function schluss(a, o) {
  a.t.stop()
  await a.ende()
  return { ...o, log: a.log }
}

/**
 * Zwei gehaltene Töne, A links und B rechts. Der Orgelton wird von selbst leiser, deshalb zählt der Abstand in dB zum
 * Render ohne Änderung an derselben Stelle. `ab`: ab wann der Pegel beim neuen Wert bleibt (±3 dB, kurze Fenster schwanken).
 */
async function zweiSpuren(more, davor = {}) {
  const song = (x, y) => lied([spur("a", "a", ORGEL, { ...LINKS, ...x }), spur("b", "b", ORGEL, { ...RECHTS, ...y })],
    { a: halten(57), b: halten(64) })
  const a = await wechsel(song(davor.a, davor.b), song(more.a, more.b))
  a.t.stop()
  const s = a.ruf - a.at, ohne = await renderSong(song(), 0, 2400)
  const o = [0, 1].map((k) => {
    const soll = (von, dauer) => ohne[k].slice(Math.round(von * SR), Math.round((von + dauer) * SR))
    const stufen = (von, dauer) => {
      const ist = verlauf(a.rec.cut(a.at + von, dauer)[k]), ref = verlauf(soll(von, dauer))
      return ist.map((v, i) => Math.max(-80, db(v || 1e-9, ref[i])))
    }
    const mittel = (w) => w.reduce((x, y) => x + y, 0) / w.length
    const w = stufen(s, 0.95), nach = mittel(w.slice(25))
    let i = w.length
    while (i > 0 && Math.abs(w[i - 1] - nach) < 3) i--
    return { vor: mittel(stufen(s - 0.5, 0.45)), nach, ab: i * 20, pegel: rms(ohne[k], SR, SR * 2) }
  })
  return schluss(a, { a: o[0], b: o[1] })
}

window.run = {
  stumm: () => zweiSpuren({ a: { mute: true } }),
  wieder_an: () => zweiSpuren({}, { a: { mute: true } }),
  solo: () => zweiSpuren({ b: { solo: true } }),
  lautstaerke: () => zweiSpuren({ a: { gain_db: -12 } }),

  /** Klavier zu Trompete. `s` legt den Ruf in den Durchgang, der Loop dauert 2 s. */
  async instrument(s) {
    const song = (program) => lied([spur("a", "m", { program })], { m: schlaege(69, 240, 200) })
    const a = await wechsel(song(0), song(56), s, 2.6, { from: 0, to: 1920 })
    const alt = mono(await renderSong(song(0), 0, 960)), neu = mono(await renderSong(song(56), 0, 960)), noten = []
    for (let i = 0; i / 4 < s + 2.2; i++) {
      const d = mono(a.rec.cut(a.at + i / 4, 0.25))
      noten.push({ ms: (a.at + i / 4 - a.ruf) * 1000, alt: shift(alt, d, 0, 8000, 300).gleich, neu: shift(neu, d, 0, 8000, 300).gleich })
    }
    return schluss(a, { noten })
  },

  /** Der zweite Ton rückt von 2,5 s auf 200 ms nach dem Ruf vor. */
  async note() {
    let ziel
    const song = (tick) => lied([spur("a", "m", ORGEL)], { m: muster([[0, 200, 69, 100], [tick, 200, 69, 100]]) })
    const a = await wechsel(song(2400), (pos) => song(ziel = Math.round(pos + 192)), 1, 2.2)
    const zeiten = einsaetze(a.rec.cut(a.at - 0.02, 3)).map((t) => t - 0.02)
    return schluss(a, { zeiten, ziel: ziel / 960, ruf: a.ruf - a.at })
  },

  /** 120 zu 240 BPM, ein Ton je Viertel, mit und ohne Loop über 4 Viertel. Im Loop C E G B, dahinter nur noch D. */
  async tempo(mitLoop) {
    const toene = Array.from({ length: 16 }, (_, i) => [i * 480, 280, [60, 64, 67, 70][i] ?? 62, 100])
    const song = (bpm) => lied([spur("a", "m", ORGEL)], { m: muster(toene) }, { tempo_map: [{ tick: 0, bpm }] })
    let vorher, nachher
    const a = await aufbau(song(120))
    if (mitLoop) a.t.setLoop({ from: 0, to: 1920 })
    const at = await start(a, 0)
    await a.bis(at + 1.2)
    const ruf = a.ctx.currentTime
    vorher = a.t.position(); a.t.setSong(song(240)); nachher = a.t.position()
    await a.bis(ruf + 2.2)
    const d = a.rec.cut(at - 0.02, 3.4), m = mono(d)
    // Nur Töne, die ganz in der Aufnahme liegen
    const zeiten = einsaetze(d).map((t) => t - 0.02).filter((t) => t < 3.1)
    const klassen = zeiten.map((t) => (((12 * Math.log2(pitch(m, Math.round((t + 0.04) * SR)) / 261.63)) % 12) + 12) % 12)
    return schluss(a, { zeiten, klassen, ruf: ruf - at, sprung: nachher - vorher })
  },

  /** Spur A (links) fällt weg, C (rechts) kommt dazu. */
  async spuren() {
    const p = { a: halten(57), c: schlaege(76, 240) }
    const a = await wechsel(lied([spur("a", "a", ORGEL, LINKS), spur("b", null)], p),
      lied([spur("b", null), spur("c", "c", ORGEL, RECHTS)], p), 1.05, 1.2)
    const [l, r] = a.rec.cut(a.ruf, 1.1), stumm = new Float32Array(l.length)
    const weg = verklungen({ cut: (...x) => [a.rec.cut(...x)[0]] }, a.ruf, 1)
    return schluss(a, { vor: rms(a.rec.cut(a.ruf - 0.3, 0.2)[0], 0, 8000), weg, neu: einsaetze([stumm, r]), ruf: a.ruf - a.at })
  },

  /** Andere Song-ID mit denselben Spur-IDs, mitten in dichten Noten */
  async anderer() {
    const a = await wechsel(lied([spur("a", "m", ORGEL)], { m: schlaege(57, 60, 50) }),
      lied([spur("a", "m", ORGEL)], { m: halten(76) }, { id: "anderer" }), 1, 1)
    const o = { state: a.t.state(), position: a.t.position(), still: verklungen(a.rec, a.ruf, 0.95),
      vor: rms(a.rec.cut(a.ruf - 0.5, 0.4)[0], 0, 17000) }
    await a.t.play()
    const los = a.ctx.currentTime
    await wait(900)
    o.ton = pitch(mono(a.rec.cut(los + 0.4, 0.4)), 0)
    return schluss(a, o)
  },

  /** A mit leisem Regler läuft, B bekommt eine neue Klangbank. Währenddessen zieht jemand A in 20 Zügen auf -6 dB. */
  async klangbank() {
    const p = { a: schlaege(57, 240, 200, [[0, "cc", 7, 50]]), b: schlaege(64, 240, 200) }
    const song = (gain_db, instrument) =>
      lied([spur("a", "a", ORGEL, { ...LINKS, gain_db }), spur("b", "b", instrument, RECHTS)], p)
    const a = await aufbau(song(0, ORGEL)), at = await start(a, 0)
    await a.bis(at + 1.05)
    for (let i = 1; i <= 20; i++) { a.t.setSong(song(i === 20 ? -6 : -i * 2, { soundfont: EIGEN })); if (i % 5 === 0) await wait(5) }
    await a.bis(at + 3.1)
    const pegel = Array.from({ length: 12 }, (_, i) => rms(a.rec.cut(at + i / 4 + 0.05, 0.15)[0], 0, 6000))
    return schluss(a, { pegel: pegel.map((v) => db(v, pegel[1])) })
  },

  /**
   * Die Orgel wechselt im Song bei 1 s zum Klavier. Kurz davor kommt eine neue Klangbank dazu, und noch während sie im
   * Worklet lädt, folgt der Stopp. Danach hält die Orgel den Ton wieder, das Klavier klänge aus.
   */
  async stoppBeimLaden() {
    const orgel = { program: 19 }, p = { a: muster([[0, 400, 57, 100]], [[960, "program", 0]]) }
    const a = await aufbau(lied([spur("a", "a", orgel)], p))
    const at = await start(a, 0), bank = [...a.engine.synths.values()][0].synth.soundBankManager, laden = bank.addSoundBank.bind(bank)
    let rest = null
    bank.addSoundBank = (...x) => { const fertig = laden(...x); a.t.stop(); return fertig.then(() => { rest = at + 1 - a.ctx.currentTime }) }
    await a.bis(at + 0.88)
    a.t.setSong(lied([spur("a", "a", orgel), spur("b", null, { soundfont: EIGEN })], p))
    await a.t.ready
    await a.bis(at + 1.3)
    a.engine.noteOn("a", 84, 110); await wait(200)
    const anfang = a.engine.level("a"); await wait(1500)
    return schluss(a, { rest, haelt: a.engine.level("a") / anfang })
  },

  /** Eine einzelne lange Note, der Stopp kommt je Versuch etwas anders um ihren Einsatz herum. Danach folgt nichts mehr. */
  async augenblick() {
    const a = await aufbau(lied([spur("a", null, ORGEL)], {})), rest = []
    await a.t.play(0); a.t.stop() // wartet, bis der Klang geladen ist
    for (let k = 0; k < 40; k++) {
      const los = a.ctx.currentTime + 0.06
      a.engine.noteOn("a", 69, 100, los)
      while (a.ctx.currentTime < los - 0.012 + (k % 10) * 0.003) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) })
      const ruf = a.ctx.currentTime
      a.engine.panic()
      await a.bis(ruf + 0.2)
      rest.push(rms(mono(a.rec.cut(ruf + 0.1, 0.05)), 0, 2205))
    }
    return schluss(a, { rest })
  },

  /** Laufender Song und dazu eine von Hand gehaltene Note */
  async panic() {
    const a = await aufbau(lied([spur("a", "a", ORGEL), spur("b", null, ORGEL)], { a: schlaege(57, 60, 50) }))
    const at = await start(a, 0)
    a.engine.noteOn("b", 76, 110)
    await a.bis(at + 0.8)
    const ruf = a.ctx.currentTime
    a.t.panic()
    const o = { state: a.t.state(), position: a.t.position(), soll: (ruf - at) * 960 }
    await a.bis(ruf + 1.5)
    o.still = verklungen(a.rec, ruf, 1.4)
    // Im Stillstand: Die Note von Hand klingt, bis panic() kommt
    a.engine.noteOn("b", 76, 110)
    await wait(400)
    const zweiter = a.ctx.currentTime
    a.t.panic()
    await a.bis(zweiter + 1)
    o.von_hand = rms(a.rec.cut(zweiter - 0.2, 0.15)[0], 0, 6000)
    o.still2 = verklungen(a.rec, zweiter, 0.95)
    return schluss(a, o)
  },
}
window.bereit = true
