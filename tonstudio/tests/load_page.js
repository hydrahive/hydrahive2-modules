// Prüfseite für test_load_browser.py: Zeitgeber aus dem Worker und ein großer Song unter Last.
import { intervalTicker, workerTicker } from "/frontend/engine/ticker"
import { createEngine } from "/frontend/engine/engine"
import { songTracks } from "/frontend/engine/songTracks"
import { Transport } from "/frontend/engine/transport"
import { readMidi } from "/frontend/midi/read"
import { cc, note, program, smf, tempo, track } from "/frontend/midi/testfile"
import { midiToSong } from "/frontend/midi/toSong"
import { both, loadBank, muster, recorder, renderSong, spur, SR, wait } from "/audio_tools.js"

const TPS = 960 // Ticks je Sekunde bei 120 BPM
const DAUER = 60, SPUREN = 16, NOTEN = 15000
const PROGRAMME = [0, 4, 16, 24, 33, 40, 48, 52, 56, 61, 65, 73, 80, 88, 11]
/** Ab hier hält jede Spur einen Akkord aus fünf Tönen, zusammen 80 Noten. */
export const DICHT = 30

/**
 * 15.000 Noten in 60 s, also 250 je Sekunde: rund fünfmal so dicht wie ein voll besetztes Stück von fünf Minuten.
 * Je Spur [Tick, Länge, Tonhöhe, Anschlag], die letzte Spur ist das Schlagzeug.
 */
export function noten() {
  return Array.from({ length: SPUREN }, (_, k) => {
    const out = Array.from({ length: 5 }, (_, i) => [DICHT * TPS, 2 * TPS, 48 + i * 4 + (k % 3), 90])
    const n = Math.floor(NOTEN / SPUREN) + (k < NOTEN % SPUREN ? 1 : 0) - out.length
    // Tonhöhen wandern reihum über zwei Oktaven, so liegt nie ein Ton auf sich selbst. Tiefer als der Akkord bleibt frei.
    for (let i = 0; i < n; i++) out.push([Math.floor((i * DAUER * TPS) / n) + (k % 4), 200, 72 - (k % 2) * 48 + (i * 7) % 24, 60 + (i * 13) % 50])
    return out.sort((a, b) => a[0] - b[0])
  })
}
export const song = () => {
  const length = DAUER * TPS, tracks = [], patterns = {}
  noten().forEach((n, k) => {
    // Regler wie in echten Dateien: je Spur alle Viertelsekunde ein Wert
    const regler = Array.from({ length: DAUER * 4 }, (_, i) => [i * 240, "cc", 11, 90 + (i * 5) % 38])
    patterns[`m${k}`] = muster(n, regler, length)
    const s = spur(`s${k}`, `m${k}`, k === SPUREN - 1 ? { drums: true } : { program: PROGRAMME[k] }, { gain_db: -12 })
    s.parts[0].length = length
    tracks.push(s)
  })
  return { format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "Last", ppq: 480, bpm: 120, time_signature: "4/4",
    tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [],
    patterns, tracks, master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "" }
}
/** `vorladen: false` lässt den Motor nicht wissen, welche Klänge kommen: So war es vor dem Vorladen. */
export async function aufbau({ vorladen = true, s = song() } = {}) {
  const ctx = new AudioContext({ sampleRate: SR }), engine = await createEngine(ctx, loadBank)
  if (!vorladen) { const echt = engine.setTracks.bind(engine); engine.setTracks = (tracks) => echt(tracks) }
  const rec = await recorder(ctx, engine.output), t = new Transport(ctx, engine)
  const t0 = performance.now()
  t.setSong(s)
  return { ctx, engine, rec, t, s, setSongMs: performance.now() - t0,
    ende: async () => { t.dispose(); await engine.dispose(); await ctx.close() } }
}


window.run = {
  /** Takte je Sekunde, wenn die Zeitgeber der Seite stillstehen: So bleibt nur, was wirklich aus dem Worker kommt. */
  async takt() {
    const echt = window.setInterval, o = {}
    let n = 0
    window.setInterval = () => 0
    try {
      const w = workerTicker()
      w.start(() => n++)
      await wait(500); n = 0; await wait(1000); o.worker = n
      w.stop(); await wait(50); n = 0; await wait(300); o.nachStopp = n
      w.start(() => n++); await wait(300); o.wieder = n
      w.dispose(); await wait(50); n = 0; await wait(300); o.nachEnde = n
      const s = intervalTicker(); s.start(() => n++); await wait(300); o.seite = n
    } finally { window.setInterval = echt }
    // Gibt es die Datei nicht, taktet die Seite
    const ohne = workerTicker(() => new Worker("/gibt-es-nicht.js", { type: "module" }))
    n = 0; ohne.start(() => n++); await wait(1000); o.ersatz = n; ohne.dispose()
    return o
  },

  /** Der ganze Song am Stück, die Aufnahme danach gegen den Offline-Render verglichen */
  async wiedergabe(vorladen = true) {
    const a = await aufbau({ vorladen }), { ctx, t, rec } = a, synth = [...a.engine.synths.values()][0].synth
    // Die Statistik des Browsers kommt nur jede Sekunde: Aussetzer vom Laden der Klangbank sollen nicht mitzählen
    await a.engine.setTracks(songTracks(a.s)); await wait(2500)
    const geladen = { ...ctx.playbackStats?.toJSON() }
    await t.play(0)
    while (t.position() <= 0) await wait(2)
    const at = ctx.currentTime - t.position() / TPS, uhr = [ctx.currentTime, performance.now()], vorher = geladen, wann = []
    let stimmen = 0, dicht = 0, start = null
    while (t.state() === "playing" && ctx.currentTime < at + DAUER + 5) {
      await wait(20)
      const s = ctx.currentTime - at
      stimmen = Math.max(stimmen, synth.voiceCount)
      const u = (ctx.playbackStats?.underrunEvents ?? 0) - (geladen.underrunEvents ?? 0)
      if (u > (wann.at(-1)?.[1] ?? 0)) wann.push([Math.round(s * 10) / 10, u])
      if (s > DICHT && s < DICHT + 2) dicht = Math.max(dicht, synth.voiceCount)
      // Der Vorlauf beim Start ist kürzer als die Vorausschau: getrennt festhalten
      if (!start && s > 0.5) { start = t.stats.minAhead; t.stats.minAhead = Infinity }
    }
    await wait(1200)
    const nachher = { ...ctx.playbackStats?.toJSON() }
    const lauf = [ctx.currentTime - uhr[0], (performance.now() - uhr[1]) / 1000]
    const live = rec.cut(at, DAUER), render = await renderSong(a.s, 0, DAUER)
    const still = (d, n = Math.round(0.01 * SR)) => { let c = 0; for (let i = SR / 10; i + n < d[0].length; i += n) if (both(d, i, i + n) < 0.001) c++; return c }
    const n = SR / 10, db = []
    for (let i = 0; i + n <= live[0].length; i += n) db.push(20 * Math.log10(both(live, i, i + n) / both(render, i, i + n)))
    const o = { noten: Object.values(a.s.patterns).reduce((c, p) => c + p.notes.length, 0), setSongMs: a.setSongMs, ...t.stats, minAheadStart: start,
      stimmen, dicht, synths: a.engine.synths.size, state: t.state(), aussetzer: nachher.underrunEvents - vorher.underrunEvents,
      aussetzerS: nachher.underrunDuration - vorher.underrunDuration, wann, uhrAbweichungMs: (lauf[0] - lauf[1]) * 1000,
      fehlendeBloecke: rec.missing(), stilleLive: still(live), stilleRender: still(render), dbMin: Math.min(...db), dbMax: Math.max(...db) }
    await a.ende()
    return o
  },

  /** Dieselben Noten als MIDI-Datei. Die Bibliothek ist schon geladen, der Motor braucht sie auch. */
  async importieren() {
    const soll = noten(), kanal = (k) => (k === SPUREN - 1 ? 9 : k < 9 ? k : k + 1)
    const datei = smf(1, 480, [track([tempo(0, 500000)]), ...soll.map((n, k) => track([
      program(0, kanal(k), PROGRAMME[k] ?? 0), ...Array.from({ length: DAUER * 4 }, (_, i) => cc(i * 240, kanal(k), 11, 90 + (i * 5) % 38)),
      ...n.flatMap(([tick, length, pitch, velocity]) => note(tick, length, kanal(k), pitch, velocity))]))])
    const ms = []
    let song
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now()
      song = midiToSong(await readMidi(datei.slice(0), "last.mid")).song
      ms.push(Math.round(performance.now() - t0))
    }
    const sortiert = (n) => JSON.stringify(n.map((x) => x.slice(0, 4)).sort((a, b) => a[0] - b[0] || a[2] - b[2]))
    const gelesen = song.tracks.map((t) => song.patterns[t.parts[0].pattern_id].notes)
    return { ms, kb: Math.round(datei.byteLength / 1024), spuren: gelesen.length, noten: gelesen.flat().length,
      gleich: gelesen.every((n, k) => sortiert(n) === sortiert(soll[k])) }
  },

  /** Wartezeit bis zum Start in ms: Klänge entpacken (Klangbank schon geladen), zweiter Start, dann ein kleiner Song */
  async wartezeit() {
    const klein = () => {
      const s = song()
      s.tracks = [s.tracks[0], s.tracks[4], s.tracks[15]]
      for (const k of [0, 4, 15]) s.patterns[`m${k}`].notes = s.patterns[`m${k}`].notes.slice(0, 40)
      return s
    }
    const messen = async (s) => {
      const a = await aufbau({ s: { ...s, tracks: s.tracks.map((t) => ({ ...t, parts: [] })) } })
      await a.t.play(0); a.t.stop(); await wait(300)
      const start = async (f) => { const t0 = performance.now(); f(); await a.t.play(0); const ms = performance.now() - t0; a.t.stop(); return Math.round(ms * 10) / 10 }
      const o = { erster: await start(() => a.t.setSong(s)), zweiter: await start(() => {}), nachRegler: await start(() => a.t.setSong({ ...s, tracks: s.tracks.map((t) => ({ ...t, gain_db: -13 })) })) }
      await a.ende()
      return o
    }
    return { gross: await messen(song()), klein: await messen(klein()) }
  },

  /** Großer Song geladen und stehen gelassen, für die Speichermessung */
  async halten(vorladen) { const a = await aufbau({ vorladen }); await a.t.play(0); a.t.stop(); await wait(500) },

  /** Im Lauf nacheinander acht Spuren auf neue Instrumente. Aussetzer und Zeit bis zum neuen Klang. */
  async wechsel(vorladen) {
    const a = await aufbau({ vorladen }), aussetzer = () => a.ctx.playbackStats.underrunEvents, ms = []
    // Der Song selbst ist in beiden Fällen warm, sonst zählen seine eigenen Aussetzer mit
    await Object.getPrototypeOf(a.engine).setTracks.call(a.engine, songTracks(a.s), a.t.events.tracks)
    await a.t.play(0); await wait(2500)
    const vorher = aussetzer()
    let s = a.s
    for (let k = 0; k < 8; k++) {
      s = { ...s, tracks: s.tracks.map((t, i) => (i === k ? { ...t, instrument: { ...t.instrument, program: 105 + k } } : t)) }
      const t0 = performance.now()
      if (!vorladen) a.engine.events.clear()
      a.t.setSong(s); await a.t.ready; ms.push(Math.round(performance.now() - t0))
      await wait(1000)
    }
    await wait(1200)
    const o = { aussetzer: aussetzer() - vorher, ms, late: a.t.stats.late, state: a.t.state() }
    await a.ende()
    return o
  },

  /** Gegenprobe: Steht die Seite länger als die Vorausschau, muss die Messung es zeigen. */
  async gegenprobe(ms) {
    const a = await aufbau()
    await a.t.play(0); await wait(1000)
    const vorher = a.t.stats.late, end = performance.now() + ms
    while (performance.now() < end);
    await wait(500)
    const late = a.t.stats.late - vorher
    await a.ende()
    return late
  },
}
window.bereit = true
