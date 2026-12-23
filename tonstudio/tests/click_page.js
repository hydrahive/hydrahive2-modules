// Prüfseite für test_click_browser.py: nimmt Klick und Musik getrennt auf und misst beide.
import { tempoClock } from "/frontend/core/time"
import { mono, muster, renderSong, rms, spur, SR, wait } from "/audio_tools.js"
import { aufbau, einsaetze, lied, start } from "/transport_page.js"

/** Hi-Hat auf jeder Viertel: setzt fast sofort ein, anders als eine Orgel. 4/4, ab Tick 1920 3/4, ab Tick 3360 90 BPM. */
const SCHLAEGE = Array.from({ length: 16 }, (_, i) => [i * 480, 100, 42, 110])
const song = (noten = SCHLAEGE) => lied([spur("a", "m", { drums: true })], { m: muster(noten) }, {
  tempo_map: [{ tick: 0, bpm: 120 }, { tick: 3360, bpm: 90 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 1920, num: 3, den: 4 }] })
const VOR = 0.02

/** Einsätze mit Frequenz (aus den Nulldurchgängen) und Spitze, in Sekunden ab `von` */
function klicks(a, von, dauer) {
  const d = a.recKlick.cut(von - VOR, dauer + VOR), m = d[0]
  return einsaetze(d, 0.002).map((s) => {
    const i = Math.round(s * SR), n = Math.round(0.02 * SR)
    let durchgaenge = 0, spitze = 0
    for (let k = i; k < i + n; k++) {
      if (m[k] < 0 !== m[k + 1] < 0) durchgaenge++
      spitze = Math.max(spitze, Math.abs(m[k]))
    }
    return { s: s - VOR, hz: (durchgaenge / 2 / n) * SR, spitze }
  })
}
const noten = (a, von, dauer) => einsaetze(a.rec.cut(von - VOR, dauer + VOR), 0.002).map((s) => s - VOR)
/** So lange braucht der Klang der Hi-Hat selbst bis zum messbaren Einsatz: Render einer Note genau auf einer Blockgrenze */
async function anschwingen() {
  const block = 128 * 160, eine = song([[480, 100, 42, 110]])
  eine.tempo_map = [{ tick: 0, bpm: (60 * SR) / block }]
  return einsaetze(await renderSong(eine, 0, 1), 0.002)[0] - block / SR
}
async function schluss(a, o) {
  a.t.stop()
  await a.ende()
  return { ...o, log: a.log, anschwingen: await anschwingen() }
}
const AN = { on: true, gainDb: 0, countInBars: 0 }

window.run = {
  /** Vom Anfang durch Takt- und Tempowechsel */
  async wechsel() {
    const a = await aufbau(song(), AN), at = await start(a, 0)
    await a.bis(at + 6.4)
    return schluss(a, { klicks: klicks(a, at, 6.2), noten: noten(a, at, 6.2) })
  },

  /** Rampe von 60 auf 180 BPM über acht Viertel, dahinter 180: live aufgenommen und offline gerendert */
  async rampe() {
    const s = song()
    s.tempo_map = [{ tick: 0, bpm: 60, ramp: true }, { tick: 3840, bpm: 180 }]
    const a = await aufbau(s, AN)
    await start(a, 0)
    // `start` rechnet mit 120 BPM zurück, hier gilt die Rampe
    const jetzt = a.ctx.currentTime, at = jetzt - tempoClock(s.tempo_map).toSeconds(a.t.position())
    await a.bis(at + 6.1)
    return schluss(a, { klicks: klicks(a, at, 5.6), noten: noten(a, at, 5.6), render: einsaetze(await renderSong(s, 0, 5.6), 0.002) })
  },

  /** Loop über den Taktwechsel: Schläge 3 und 4 aus dem 4/4-Takt, 1 aus dem 3/4-Takt */
  async loop() {
    const a = await aufbau(song(), AN)
    a.t.setLoop({ from: 960, to: 2400 })
    const at = await start(a, 960)
    await a.bis(at + 6.3)
    return schluss(a, { klicks: klicks(a, at, 6.1), noten: noten(a, at, 6.1) })
  },

  /** Vorzählen bei ausgeschaltetem Klick, dann der Song ab `tick` */
  async vorzaehlen(tick, takte) {
    const a = await aufbau(song(), { ...AN, on: false, countInBars: takte })
    const ruf = a.ctx.currentTime
    const p = a.t.play(tick)
    await p
    const o = { state: a.t.state(), position: a.t.position() }
    while (a.t.state() === "counting") await wait(5)
    const ende = a.ctx.currentTime
    await wait(900)
    const dauer = ende - ruf + 0.7
    return schluss(a, { ...o, ende: ende - ruf, klicks: klicks(a, ruf, dauer), noten: noten(a, ruf, dauer) })
  },

  /** Stopp mitten im Vorzählen, 60 ms vor dem dritten Schlag: Der ist schon geplant. */
  async abbruch() {
    const a = await aufbau(song(), { ...AN, countInBars: 2 }), ruf = a.ctx.currentTime
    await a.t.play(960)
    let erster
    while (!(erster = klicks(a, ruf, a.ctx.currentTime - ruf)[0]?.s)) await wait(20)
    await a.bis(ruf + erster + 0.94)
    const zaehlt = a.t.state()
    a.t.stop()
    const o = { zaehlt, state: a.t.state(), position: a.t.position() }
    await a.bis(ruf + erster + 5)
    return schluss(a, { ...o, klicks: klicks(a, ruf, erster + 4.9), noten: noten(a, ruf, erster + 4.9) })
  },

  /** Im Lauf: aus, wieder an, leiser. Am Ende Stopp 60 ms vor einem Schlag. Der Song hat keine Noten. */
  async imLauf() {
    const leer = song([[0, 7600, 0, 1]])
    leer.tracks[0].mute = true
    leer.tempo_map = [{ tick: 0, bpm: 120 }]
    const a = await aufbau(leer, AN), at = await start(a, 0)
    await a.bis(at + 1.4); a.t.setClick({ ...AN, on: false })          // Schlag bei 1,5 s ist schon geplant
    await a.bis(at + 2.9); a.t.setClick(AN)                            // Schlag bei 3,0 s liegt in der Vorausschau
    await a.bis(at + 4.2); a.t.setClick({ ...AN, gainDb: -12 })
    await a.bis(at + 5.94); a.t.stop()
    await a.bis(at + 7.2)
    const musik = rms(mono(a.rec.cut(at, 7)), 0, 7 * SR)
    a.t.setClick(AN); await a.t.play(0)
    const render = await renderSong(leer, 0, 2)
    return schluss(a, { klicks: klicks(a, at, 7), musik, render: rms(mono(render), 0, 2 * SR) })
  },
}
window.bereit = true
