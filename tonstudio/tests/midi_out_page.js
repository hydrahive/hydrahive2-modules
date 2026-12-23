// Prüfseite für test_midi_out_browser.py: echter Motor, echter Transport, nachgebildeter Ausgang, der Zeitstempel mitschreibt.
import { createEngine } from "/frontend/engine/engine"
import { Transport } from "/frontend/engine/transport"
import { connect } from "/frontend/studio/midi/access"
import { MidiOut } from "/frontend/studio/midi/out"
import { setClock, useSinks } from "/frontend/studio/midi/sinks"
import { loadBank, muster, spur, SR, wait } from "/audio_tools.js"
import { lied } from "/transport_page.js"

const sent = []
const ausgang = { id: "g", name: "Synth", type: "output", state: "connected", open: async () => ausgang, close: async () => ausgang,
  send: (bytes, stamp) => sent.push({ bytes: [...bytes], stamp, jetzt: performance.now() }) }
const ms = (x) => +x.toFixed(3)
const mitte = (list) => [...list].sort((a, b) => a - b)[list.length >> 1]

async function aufbau(song) {
  navigator.requestMIDIAccess = async () => ({ inputs: new Map(), outputs: new Map([["g", ausgang]]), onstatechange: null })
  await connect()
  const ctx = new AudioContext({ sampleRate: SR }), engine = await createEngine(ctx, loadBank)
  const t = new Transport(ctx, engine, ctx.destination, null, new MidiOut(ctx))
  useSinks.setState({ sinks: { a: { device: { id: "g", name: "Synth" }, channel: 1, silent: false, program: true } } })
  setClock({ id: "g", name: "Synth" }, true)
  t.setSong(song)
  // Unabhängig vom Ausgang gemessen: Wann auf der Uhr der Seite war die Audio-Uhr bei 0?
  const null0 = []
  const messen = () => { const s = ctx.getOutputTimestamp(); if (s.contextTime > 0) null0.push(s.performanceTime - s.contextTime * 1000) }
  return { ctx, t, null0, messen, ende: async () => { t.dispose(); await engine.dispose(); await ctx.close() } }
}

/** Größte Abweichung von den Sollzeiten (Sekunden ab dem ersten Schlag), Drift: Ende gegen Anfang */
function vergleich(stamps, soll) {
  const ab = stamps.map((s, i) => s - soll[i] * 1000), m = mitte(ab), n = Math.max(1, Math.floor(ab.length / 10))
  const schnitt = (list) => list.reduce((x, y) => x + y, 0) / list.length
  return { anzahl: stamps.length, groesste: ms(Math.max(...ab.map((x) => Math.abs(x - m)))), drift: ms(schnitt(ab.slice(-n)) - schnitt(ab.slice(0, n))), mitte: m }
}

window.run = {
  /** `sekunden` Achtelnoten bei 120 BPM, ab der Hälfte 90 BPM. Dabei bremst etwas die Seite. */
  async messung(sekunden) {
    const halb = sekunden * 480, ende = halb + sekunden * 360          // Ticks: je Hälfte `sekunden / 2`
    const anzahl = Math.floor(ende / 240)
    const noten = Array.from({ length: anzahl }, (_, i) => [i * 240, 120, 60 + (i % 12), 100])
    const song = lied([{ ...spur("a", "m", { program: 16 }), parts: [{ id: "p", pattern_id: "m", tick_start: 0, length: ende, offset: 0, mute: false }] }],
      { m: { ...muster(noten), length: ende } }, { tempo_map: [{ tick: 0, bpm: 120 }, { tick: halb, bpm: 90 }] })
    const sek = (tick) => (tick < halb ? tick / 960 : halb / 960 + (tick - halb) / 720)
    const a = await aufbau(song)
    await a.t.play(0)
    while (a.t.state() !== "stopped") {
      a.messen()
      const bis = performance.now() + 30
      while (performance.now() < bis);
      await wait(20)
    }
    await wait(50)
    const on = sent.filter((s) => s.bytes[0] === 0x90), clock = sent.filter((s) => s.bytes[0] === 0xf8)
    const noten2 = vergleich(on.map((s) => s.stamp), on.map((_, i) => sek(i * 240)))
    const schlaege = vergleich(clock.map((s) => s.stamp), clock.map((_, i) => sek(i * 20)))
    const vorsprung = Math.min(...[...on, ...clock].map((s) => s.stamp - s.jetzt))
    const wach = a.t.stats, erste = a.ctx.getOutputTimestamp()
    const out = { noten: noten2, schlaege, sollNoten: anzahl, sollSchlaege: Math.ceil(ende / 20), vorsprung: ms(vorsprung), verspaetet: wach.late,
      latenz: ms((a.ctx.outputLatency || 0) * 1000), spreizung: ms(Math.max(...a.null0) - Math.min(...a.null0)),
      zueinander: ms(noten2.mitte - schlaege.mitte), start: sent.filter((s) => s.bytes[0] === 0xfa).length, stopp: sent.at(-1).bytes, stempel: erste.contextTime > 0 }
    await a.ende()
    return out
  },
  /** Gehört gegen gesendet: Klingt der Ton im Studio und am Gerät gleichzeitig? `start` kommt aus dem Ablaufplaner. */
  async gleichzeitig() {
    const a = await aufbau(lied([spur("a", "m", { program: 16 })], { m: muster([[0, 240, 60, 100], [960, 240, 62, 100]]) }))
    await a.t.play(0)
    while (a.t.position() <= 0) await wait(2)
    const start = a.ctx.currentTime - a.t.position() / 960
    for (let i = 0; i < 60; i++) { a.messen(); await wait(20) }
    const on = sent.filter((s) => s.bytes[0] === 0x90).map((s) => s.stamp), soll = start * 1000 + mitte(a.null0)
    a.t.stop()
    await wait(50)
    const nachStopp = sent.filter((s) => s.bytes[0] === 0x90).length
    await wait(300)
    const spaeter = sent.filter((s) => s.bytes[0] === 0x90).length
    await a.ende()
    return { ab: on.map((s, i) => ms(s - soll - i * 1000)), nachStopp, spaeter, letzte: sent.slice(-6).map((s) => s.bytes) }
  },
}
window.bereit = true
