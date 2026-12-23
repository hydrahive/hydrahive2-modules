// Prüfseite für test_load_browser.py: Zeitgeber aus dem Worker und ein großer Song unter Last.
import { intervalTicker, workerTicker } from "/frontend/engine/ticker"
import { createEngine } from "/frontend/engine/engine"
import { SynthInstance } from "/frontend/engine/instance"
import { loadLibrary } from "/frontend/engine/library"
import { songTracks } from "/frontend/engine/songTracks"
import { Transport } from "/frontend/engine/transport"
import { readMidi } from "/frontend/midi/read"
import { cc, note, program, smf, tempo, track } from "/frontend/midi/testfile"
import { midiToSong } from "/frontend/midi/toSong"
import { both, EIGEN, loadBank, muster, recorder, renderSong, spur, SR, wait } from "/audio_tools.js"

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
      fehlendeBloecke: rec.missing(), gegenprobe: [1, 2, 3, 7].map(rec.missingWithout), stilleLive: still(live), stilleRender: still(render), dbMin: Math.min(...db), dbMax: Math.max(...db) }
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

  /**
   * Dieselbe Bibliothek ohne Audio-Thread, damit man hineinsehen kann: Was fehlt nach dem Vorladen noch, wenn die Spur
   * wirklich spielt? Dazu, ob das Vorladen einen Kanal verstellt.
   */
  async abdeckung() {
    const { core } = await loadLibrary(), o = {}
    const faelle = {
      klavier: [{}, []],
      schlagzeug: [{ drums: true }, []],
      schlagzeugWechsel: [{ drums: true }, [[1, "program", 25]]],
      wechsel: [{ program: 5 }, [[1, "program", 56], [2, "program", 73]]],
      bankwechsel: [{ program: 5 }, [[1, "cc", 0, 8], [1, "program", 80]]],
      verschoben: [{}, [[1, "cc", 101, 0], [1, "cc", 100, 2], [1, "cc", 6, 69]]],
      eigene: [{ soundfont: EIGEN }, []],
      eigeneWechsel: [{ soundfont: EIGEN }, [[1, "cc", 0, 0], [1, "program", 3]]],
    }
    for (const [name, [instrument, wechsel]] of Object.entries(faelle)) {
      let proc
      class Synth {
        isReady = Promise.resolve(); currentTime = 0
        constructor() {
          proc = new core.SpessaSynthProcessor(44100, { eventsEnabled: false }); this.midiChannels = proc.midiChannels
          this.soundBankManager = { addSoundBank: async (b, id, off) => proc.soundBankManager.addSoundBank(core.SoundBankLoader.fromArrayBuffer(b), id, off) }
        }
        setSystemParameter() {}
        controllerChange(ch, cc, v) { proc.processMessage([0xb0 | ch, cc, v]) }
        pitchWheel(ch, v) { proc.processMessage([0xe0 | ch, v & 127, v >> 7]) }
        programChange(ch, p) { proc.processMessage([0xc0 | ch, p]) }
        noteOn(ch, p, v) { proc.processMessage([0x90 | ch, p, v]) }
      }
      class Sequencer {
        eventHandler = { addEvent: (e, _, f) => { if (e === "songChange") this.fertig = f } }
        constructor() { this.seq = new core.SpessaSynthSequencer(proc) }
        set externalMIDIPlayback(v) { this.seq.externalMIDIPlayback = v }
        loadNewSongList(l) { this.seq.loadNewSongList(l); setTimeout(this.fertig) }
      }
      const synth = new SynthInstance({}, { lib: { WorkletSynthesizer: Synth, Sequencer }, core }), t = { soundfont: "builtin", bank: 0, program: 0, drums: false, ...instrument }
      await proc.processorInitialized
      await synth.loadBanks(["builtin", t.soundfont], loadBank)
      synth.setInstrument(3, t); synth.event(3, [0, "cc", 7, 33], 0); synth.event(3, [0, "bend", 9000], 0)
      const noten = [0, 1, 2].flatMap((time) => [
        ...wechsel.filter((w) => w[0] === time).map((event) => ({ time, type: "event", event })),
        ...[38, 42, 60, 67].map((pitch, i) => ({ time, type: "on", pitch, velocity: 50 + i * 20 }))])
      const aktiv = () => proc.voices.filter((v) => v.isActive).length
      const stand = () => JSON.stringify(proc.getSnapshot()), vorher = stand()
      await synth.preload(t, noten, () => false, () => false)
      const klaenge = proc.cachedVoices.size, gleich = vorher === stand() && aktiv() === 0
      for (const e of noten) e.type === "on" ? synth.noteOn(3, e.pitch, e.velocity, 0) : synth.event(3, e.event, 0)
      o[name] = { klaenge, fehlen: proc.cachedVoices.size - klaenge, gleich, stimmen: aktiv() }
    }
    return o
  },

  /**
   * Im Lauf wechseln alle 15 Melodie-Spuren zugleich das Instrument, `vorher` Sekunden vor der dichten Stelle. Dort
   * schlagen 75 Töne auf einmal an. `ms`: So lange spielen die alten Klänge weiter.
   */
  async wechsel(vorher, vorladen = true) {
    const a = await aufbau(), aussetzer = () => a.ctx.playbackStats.underrunEvents
    const von = DICHT - vorher - 2.5
    await a.t.play(von * TPS)
    while (a.t.position() < (DICHT - vorher) * TPS) await wait(5)
    const n = aussetzer(), t0 = performance.now(), at = a.ctx.currentTime - (a.t.position() / TPS - von)
    if (!vorladen) { const echt = a.engine.setTracks.bind(a.engine); a.engine.setTracks = (t) => { a.engine.events.clear(); return echt(t) } }
    a.t.setSong({ ...a.s, tracks: a.s.tracks.map((t, i) => (i < 15 ? { ...t, instrument: { ...t.instrument, program: 17 + i } } : t)) })
    await a.t.ready
    const ms = Math.round(performance.now() - t0)
    while (a.t.position() < (DICHT + 3) * TPS) await wait(20)
    await wait(1200)
    // Bis zum Wechsel klingt es wie der alte Song: Das Vorladen stört keinen laufenden Ton
    const dauer = 2.4 + ms / 1000, live = a.rec.cut(at, dauer), render = await renderSong(a.s, von, von + dauer), db = [], f = SR / 10
    for (let i = 0; i + f <= live[0].length; i += f) db.push(Math.abs(20 * Math.log10(both(live, i, i + f) / both(render, i, i + f))))
    const o = { aussetzer: aussetzer() - n, ms, late: a.t.stats.late, dbAbweichung: Math.max(...db) }
    await a.ende()
    return o
  },

  /**
   * Wie `wechsel`, aber zugleich kommt eine neue Klangbank dazu. Sie setzt alle Kanäle zurück, deshalb gelten die neuen
   * Instrumente sofort und ihre Klänge werden im Lauf entpackt. `nachgeholt`: Millisekunden, bis das fertig ist.
   */
  async wechselMitBank(vorher) {
    const a = await aufbau(), aussetzer = () => a.ctx.playbackStats.underrunEvents, von = DICHT - vorher - 2.5
    const neu = { ...a.s, tracks: a.s.tracks.map((t, i) => ({ ...t, instrument: { ...t.instrument, ...(i < 14 ? { program: 17 + i } : i === 14 ? { soundfont: EIGEN, program: 0 } : {}) } })) }
    await a.t.play(von * TPS)
    while (a.t.position() < (DICHT - vorher) * TPS) await wait(5)
    const n = aussetzer(), t0 = performance.now(), at = a.ctx.currentTime - (a.t.position() / TPS - von)
    a.t.setSong(neu)
    await a.t.ready
    const ms = Math.round(performance.now() - t0), dann = a.t.position() / TPS
    await a.engine.queue
    const nachgeholt = Math.round(performance.now() - t0) - ms
    while (a.t.position() < (DICHT + 3) * TPS) await wait(20)
    await wait(1200)
    // Ab einer halben Sekunde nach dem Wechsel klingt es wie der Render des neuen Songs, auch während des Entpackens
    const ab = dann + 0.5, dauer = DICHT + 2.5 - ab, live = a.rec.cut(at + ab - von, dauer), render = await renderSong(neu, von, DICHT + 2.5), db = [], f = SR / 10
    const r = render.map((d) => d.slice(Math.round((ab - von) * SR)))
    for (let i = 0; i + f <= live[0].length; i += f) db.push(Math.abs(20 * Math.log10(both(live, i, i + f) / both(r, i, i + f))))
    const o = { aussetzer: aussetzer() - n, ms, nachgeholt, late: a.t.stats.late, fehlendeBloecke: a.rec.missing(), dbAbweichung: Math.max(...db) }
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
