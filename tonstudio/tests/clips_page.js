// Prüfseite für test_clips_browser.py: Audiospuren im Render gegen die Wiedergabe und gegen den ausgerechneten Klang.
import { freezeTrack } from "/frontend/engine/freeze"
import { renderOffline } from "/frontend/engine/offline"
import { decoder, SampleStore } from "/frontend/engine/samples"
import { stretchSound } from "/frontend/engine/stretchSound"
import { crossfadeClips, moveClips, setFade, splitClips } from "/frontend/edit/clips"
import { templateOf } from "/frontend/studio/produce/range"
import { loadBank, muster, rms, spur, SR, wait } from "/audio_tools.js"
import { audio, wav } from "/mix_page.js"
import { aufbau, lied, start } from "/transport_page.js"

const db = (x) => +(20 * Math.log10(x || 1e-10)).toFixed(2)
/** Die Tonhöhe steigt mit der Zeit: Eine falsche Stelle in der Datei fällt sofort auf. */
const steigt = (t) => 0.4 * Math.sin(2 * Math.PI * (300 * t + 60 * t * t))
const KLAENGE = { "steigt.wav": [6, steigt], "schlag.wav": [0.1, (t) => 0.8 * Math.sin(2 * Math.PI * 200 * t)], "ton.wav": [6, (t) => 0.3 * Math.sin(2 * Math.PI * 1000 * t)] }
/** Steht für die Bibliothek: ein Klang, dessen Wert an jeder Stelle bekannt ist. Prüft nur den Weg dorthin, nicht das Dehnen selbst. */
let gerechnet = 0
async function ersatz(b, from, to, tempo) {
  gerechnet++
  const out = new AudioBuffer({ numberOfChannels: b.numberOfChannels, length: Math.round((to - from) / tempo * b.sampleRate), sampleRate: b.sampleRate })
  for (let c = 0; c < b.numberOfChannels; c++) { const d = out.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = steigt(from + (i / b.sampleRate) * tempo) }
  return out
}
const lager = (rate = SR, klaenge = KLAENGE) => new SampleStore(async (q) => { if (!klaenge[q]) throw new Error("fehlt"); return wav(...klaenge[q]) }, decoder(rate), undefined, ersatz)
let nr = 0
const clip = (source_rel, more) => ({ id: `c${nr++}`, source_rel, t_start: 0, src_start: 0, src_end: KLAENGE[source_rel]?.[0] ?? 6, gain_db: 0, fade_in: 0, fade_out: 0, ...more })
const sp = (id, more) => ({ ...audio(more), id })
const BLENDE = { t_start: 0.5, src_start: 1, src_end: 2.75, gain_db: -6, fade_in: 0.4, fade_out: 0.6 }
const KETTE = { on: true, source: "k", pitch: null, amount_db: 20, attack_ms: 5, release_ms: 100 }
const gruppe = (more) => [{ id: "g", name: "", color: null, mute: false, solo: false, ...more }]
const schlaege = () => [0.5, 1, 1.75].map((t_start) => clip("schlag.wav", { t_start }))
const ORGEL = { m: muster([[240, 900, 57, 100], [1440, 900, 64, 100]], [], 5760) }
const orgel = (more) => spur("o", "m", { program: 16 }, { parts: [{ id: "b", pattern_id: "m", tick_start: 0, length: 5760, offset: 0, mute: false }], ...more })
const FAELLE = {
  tempo: () => lied([sp("a", { clips: [clip("steigt.wav", { ...BLENDE, tempo: 0.8 })] })], {}),
  blenden: () => lied([sp("a", { clips: [clip("steigt.wav", BLENDE)] })], {}),
  schlaege: () => lied([sp("a", { clips: schlaege(), pan: 0.5, gain_db: -3 })], {}),
  hall: () => lied([sp("a", { clips: schlaege(), group: "g", sends: { reverb: 0.5 } })], {}, { groups: gruppe({ gain_db: -6, sends: { echo: 0.5 } }) }),
  kurve: () => lied([sp("a", { clips: [clip("ton.wav")], group: "g", automation: [{ param: "gain_db", on: true, points: [{ tick: 0, value: -20 }, { tick: 1440, value: 0 }, { tick: 1920, value: -9, hold: true }] }] })], {},
    { groups: gruppe({ automation: [{ param: "gain_db", on: true, points: [{ tick: 0, value: 0 }, { tick: 2400, value: -12 }] }] }) }),
  kette: () => lied([sp("a", { clips: [clip("ton.wav")], sidechain: KETTE }), sp("k", { clips: schlaege() })], {}),
  kette_gruppe: () => lied([sp("a", { clips: [clip("ton.wav")], group: "g" }), sp("k", { clips: schlaege(), mute: true })], {}, { groups: gruppe({ sidechain: KETTE }) }),
  orgel: () => lied([orgel()], ORGEL),
  gemischt: () => lied([orgel(), sp("a", { clips: schlaege(), effects: {} }), sp("still", { clips: [clip("ton.wav")], mute: true })], ORGEL),
}
const seiten = (b) => [b.getChannelData(0), b.getChannelData(1)]
const rechne = async (s, from, to, store = lager(), rate = SR) => seiten(await renderOffline(s, { from, to, sampleRate: rate }, loadBank, undefined, store))
/** Erste Stelle nach jeder Pause, an der es deutlich laut wird, in Sekunden */
function einsaetze(d) {
  const n = Math.round(0.001 * SR), out = []; let ruhe = 99
  for (let i = 0; i + n < d.length; i += n) { let m = 0; for (let k = i; k < i + n; k++) m = Math.max(m, Math.abs(d[k])); if (m < 0.02) ruhe++; else { if (ruhe > 30) out.push(+(i / SR).toFixed(4)); ruhe = 0 } }
  return out
}

window.run = {
  /** Der Render gegen den ausgerechneten Klang des Clips, Wert für Wert. Vorn blendet ein angeschnittener Clip 3 ms ein, das zählt nicht. */
  async genau(von) {
    const [d] = await rechne(FAELLE.blenden(), von, 2.6), c = BLENDE, laenge = c.src_end - c.src_start; let fehler = 0, pegel = 0
    for (let i = Math.round(0.004 * SR); i < d.length; i++) {
      const t = von + i / SR - c.t_start, blende = t < 0 || t > laenge ? 0 : Math.min(1, t / c.fade_in, (laenge - t) / c.fade_out)
      const soll = blende * 10 ** (c.gain_db / 20) * Math.SQRT1_2 * steigt(t + c.src_start)
      fehler = Math.max(fehler, Math.abs(d[i] - soll)); pegel = Math.max(pegel, Math.abs(soll))
    }
    return { fehler, pegel }
  },
  /** Wiedergabe gegen Render: Pegel in Fenstern und Einsätze */
  async vergleich(fall, tick = 0, fenster = 0.05) {
    const s = FAELLE[fall](), store = lager(), dauer = 2.6, a = await aufbau(s, undefined, store); await a.t.loaded(); a.t.setOpenEnd(true)
    await start(a, tick); const at = a.t.timeline.start; await a.bis(at + dauer + 0.2); a.t.stop(); await wait(100)
    const live = a.rec.cut(at, dauer), fehlt = a.rec.missing(); await a.ende()
    const fertig = await rechne(s, tick / 960, tick / 960 + dauer, store), werte = []
    for (let t = 0.01; t + fenster < dauer; t += fenster) for (const side of [0, 1]) {
      const [x, y] = [live, fertig].map((d) => db(rms(d[side], Math.round(t * SR), Math.round((t + fenster) * SR))))
      if (Math.max(x, y) > -45) werte.push([+t.toFixed(2), x, y, +Math.abs(x - y).toFixed(2)])
    }
    return { schlimmste: werte.reduce((m, w) => (w[3] > m[3] ? w : m)), stellen: werte.length, laut: Math.max(...werte.map((w) => w[2])), einsatz: [live, fertig].map((d) => einsaetze(d[0])), fehlt }
  },
  /** Kurve und Seitenkette im Render an festen Stellen, bezogen auf die erste */
  async stellen(fall, zeiten) {
    const s = FAELLE[fall](); if (fall === "kette") s.tracks[1].mute = true
    const [d] = await rechne(s, 0, 2.6), p = (t) => db(rms(d, Math.round(t * SR), Math.round((t + 0.005) * SR)))
    return zeiten.map((t) => +(p(t) - p(zeiten[0])).toFixed(2))
  },
  /** Ein geteilter Clip gegen den ungeteilten, Wert für Wert: im Render und als Wiedergabe über die Naht hinweg */
  async geteilt() {
    const ganz = lied([sp("a", { clips: [clip("steigt.wav", { ...BLENDE, gain_db: 0 })] })], {}), id = ganz.tracks[0].clips[0].id
    const zwei = splitClips(ganz, [id], 1.234), drei = splitClips(zwei, zwei.tracks[0].clips.map((c) => c.id), 1.5), store = lager()
    const [a, b] = [(await rechne(ganz, 0, 2.6, store))[0], (await rechne(drei, 0, 2.6, store))[0]]
    return { teile: drei.tracks[0].clips.length, fehler: a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0), pegel: a.reduce((m, v) => Math.max(m, Math.abs(v)), 0) }
  },
  /** Clip mit eigenem Tempo, mit Ersatzklang: gegen den ausgerechneten Wert, geteilt gegen ungeteilt, und wie oft gerechnet wurde */
  async tempo(tempo) {
    const c = clip("steigt.wav", { t_start: 0.5, src_start: 1, src_end: 2.6, tempo }), ganz = lied([sp("a", { clips: [c] })], {}), store = lager(), dauer = 0.5 + 1.6 / tempo + 0.3
    gerechnet = 0
    const zwei = splitClips(ganz, [c.id], 0.9), [a] = await rechne(ganz, 0, dauer, store), [b] = await rechne(zwei, 0, dauer, store); let fehler = 0, naht = 0, pegel = 0
    for (let i = 0; i < a.length; i++) {
      const t = i / SR - 0.5, soll = t < 0 || t >= 1.6 / tempo - 1 / SR ? 0 : Math.SQRT1_2 * steigt(1 + t * tempo)
      if (Math.abs(t) > 0.004 && Math.abs(t - 1.6 / tempo) > 0.004) fehler = Math.max(fehler, Math.abs(a[i] - soll))
      naht = Math.max(naht, Math.abs(a[i] - b[i])); pegel = Math.max(pegel, Math.abs(a[i]))
    }
    return { fehler, naht, pegel, gerechnet, teile: zwei.tracks[0].clips.length }
  },
  /** Echte Bibliothek: Tonhöhe in Cent, Pegel in 50-ms-Fenstern, Versatz kurzer Schläge und Pegel ganz am Anfang und Ende, Ausschnitt mitten aus der Datei */
  async dehnen(tempo, rate) {
    const neu = (f, sek) => { const b = new AudioBuffer({ numberOfChannels: 2, length: sek * rate, sampleRate: rate }); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = f(i / rate, c) } return b }
    const cent = [], pegel = [], w = Math.round(rate / 20); let laenge = 0
    for (const f of [55, 329.6, 440, 3000]) {
      const y = (await stretchSound(neu((t, c) => 0.5 * Math.sin(2 * Math.PI * f * (c ? 1.5 : 1) * t), 4), 0.5, 3.5, tempo)), hz = [0, 1].map((c) => {
        const x = y.getChannelData(c), z = []
        for (let i = Math.round(x.length / 5); i < x.length * 0.8; i++) if (x[i - 1] < 0 && x[i] >= 0) z.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]))
        return ((z.length - 1) * rate) / (z.at(-1) - z[0])
      })
      cent.push(1200 * Math.log2(hz[0] / f), 1200 * Math.log2(hz[1] / f / 1.5)); laenge = Math.max(laenge, Math.abs(y.length - (3 / tempo) * rate))
      const x = y.getChannelData(0); for (let i = 0; i + w <= x.length; i += w) pegel.push(db(rms(x, i, i + w) / (0.5 * Math.SQRT1_2)))
    }
    const y = (await stretchSound(neu((t) => { const k = t % 0.5; return k < 0.02 ? 0.8 * Math.sin(2 * Math.PI * 900 * k) * Math.exp(-k * 240) : 0 }, 4), 0.25, 3.75, tempo)).getChannelData(0), versatz = []
    for (let k = 0; k < 7; k++) {
      const soll = ((0.25 + k * 0.5) / tempo) * rate; let best = 0, bei = 0
      for (let i = Math.round(soll - (0.2 / tempo) * rate); i < soll + (0.2 / tempo) * rate; i++) if (Math.abs(y[i]) > best) { best = Math.abs(y[i]); bei = i }
      versatz.push(+((1000 * (bei - soll)) / rate).toFixed(1))
    }
    return { cent: Math.max(...cent.map(Math.abs)), leise: Math.min(...pegel), laut: Math.max(...pegel), laenge, versatz }
  },
  /** Oft hintereinander, danach ein kaputter Aufruf: kommt als Fehler an und hängt nicht */
  async dehnenOft(n) {
    const b = new AudioBuffer({ numberOfChannels: 1, length: SR / 2, sampleRate: SR }); let erster, gleich = true; b.getChannelData(0).forEach((_, i, d) => { d[i] = steigt(i / SR) })
    for (let i = 0; i < n; i++) { const x = (await stretchSound(b, 0, 0.5, 0.8)).getChannelData(0); erster ??= x; gleich &&= x.every((v, j) => v === erster[j]) }
    const fehler = await stretchSound(b, 0, 0.5, NaN).then(() => null, (e) => e.code ?? String(e))
    return { gleich, fehler }
  },
  /** Fünf Minuten Stereo: Rechenzeit, und ob die Seite dabei flüssig bleibt */
  async dehnenLang() {
    const b = new AudioBuffer({ numberOfChannels: 2, length: 300 * SR, sampleRate: SR }); for (let c = 0; c < 2; c++) b.getChannelData(c).forEach((_, i, d) => { d[i] = 0.3 * Math.sin(i / (20 + c)) })
    let letzter = performance.now(), stau = 0, an = true; const tick = () => { const t = performance.now(); stau = Math.max(stau, t - letzter); letzter = t; if (an) setTimeout(tick, 0) }; tick()
    const t = performance.now(), y = await stretchSound(b, 0, 300, 0.8); an = false
    return { ms: Math.round(performance.now() - t), stau: Math.round(stau), sekunden: y.duration }
  },
  /** Überblendung zweier verschiedener Klänge: Pegel in 50-ms-Fenstern. `gleich`: derselbe Klang an derselben Stelle, dort zählt die Summe */
  async ueberblendung(gleich) {
    const store = lager(SR, { "links.wav": [6, (t) => 0.4 * Math.sin(2 * Math.PI * 1000 * t)], "rechts.wav": [6, (t) => 0.4 * Math.sin(2 * Math.PI * 1370 * t)] })
    const s = lied([sp("a", { clips: [clip("links.wav", { src_end: 2 }), clip(gleich ? "links.wav" : "rechts.wav", { t_start: 1, src_start: gleich ? 1 : 0, src_end: gleich ? 3 : 2 })] })], {})
    const [d] = await rechne(crossfadeClips(s, s.tracks[0].clips.map((c) => c.id)), 0, 3, store), werte = []
    for (let t = 0.5; t < 2.5; t += 0.05) werte.push(db(rms(d, Math.round(t * SR), Math.round((t + 0.05) * SR))))
    return { tiefste: Math.min(...werte) - werte[0], hoechste: Math.max(...werte) - werte[0] }
  },
  /** Im Lauf bearbeiten: Der Dauerton der Nachbarspur und der Rest des Clips dürfen nichts merken. `tat` ändert nur, was noch kommt. */
  async im_lauf(tat) {
    const c = clip("ton.wav", { src_end: 4 }), nachbar = clip("tief.wav", { src_end: 4 }), store = lager(SR, { ...KLAENGE, "tief.wav": [6, (t) => 0.3 * Math.sin(2 * Math.PI * 250 * t)] })
    const s = lied([sp("a", { clips: [c], pan: -1 }), sp("b", { clips: [nachbar], pan: 1 })], {}), a = await aufbau(s, undefined, store); await a.t.loaded(); a.t.setOpenEnd(true)
    const TATEN = { teilen: (x) => splitClips(x, [c.id], 1.6), blende: (x) => setFade(x, [c.id], "fade_out", 1), weg: (x) => moveClips(x, [c.id], { seconds: 6 }) }
    await start(a, 0); const at = a.t.timeline.start; await a.bis(at + 0.8); a.t.setSong(TATEN[tat](s)); const wann = a.ctx.currentTime - at; await a.bis(at + 2.6); a.t.stop(); await wait(100)
    const [l, r] = a.rec.cut(at, 2.4), fehlt = a.rec.missing(); await a.ende()
    const reihe = (d) => { const w = []; for (let t = 0.1; t < 2.35; t += 0.01) w.push(db(rms(d, Math.round(t * SR), Math.round((t + 0.02) * SR)))); return w }, spanne = (w) => +(Math.max(...w) - Math.min(...w)).toFixed(2)
    const links = reihe(l); return { fehlt, wann, nachbar: spanne(reihe(r)), vorher: spanne(links.slice(0, 60)), danach: spanne(links), ende: links.at(-1) }
  },
  /** Leere und fast leere Songs */
  async leer() {
    const laut = (d) => db(Math.max(...d.map((x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))), nur = FAELLE.blenden(), out = {}
    out.nurAudio = laut(await rechne(nur, 0, 2)); out.bereich = (await rechne(nur, 1, 1))[0].length; out.dahinter = laut(await rechne(nur, 5, 6)); out.ohneSpur = laut(await rechne(lied([], {}), 0, 1))
    out.ohneClip = laut(await rechne(lied([sp("a", {})], {}), 0, 1)); out.midiLeer = (await rechne(lied([orgel()], ORGEL), 1, 1))[0].length
    const weg = lied([sp("a", { clips: [clip("weg.wav")] }), sp("b", { clips: schlaege() })], {}), store = lager()
    out.fehlt = (await store.missing(weg)).map((x) => [x.source, x.trackIds]); out.trotzdem = laut(await rechne(weg, 0, 2, store)); return out
  },
  /** Vorlage für Lyria und Einfrieren: mit und ohne Audiospuren im Song derselbe Klang */
  async vorlage() {
    const store = lager(), ohne = lied([orgel()], ORGEL), mit = lied([orgel(), sp("a", { clips: [clip("ton.wav")], solo: true }), sp("b", { clips: schlaege(), sends: { reverb: 1 } })], ORGEL)
    const laut = (d) => db(Math.max(...d.map((x) => rms(x, 0, x.length)))), abstand = (a, b) => db(Math.max(...a.map((x, i) => x.reduce((m, v, k) => Math.max(m, Math.abs(v - b[i][k])), 0))))
    const bild = async (s) => { const { song } = templateOf(s, null); return [song.tracks.map((t) => t.id), await rechne(song, 0, 2.6, store)] }, out = {}
    const [, a] = await bild(ohne), [ids, b] = await bild(mit); out.ids = ids; out.laut = laut(a); out.abstand = abstand(a, b)
    // Mit Seitenkette geht der Auslöser lautlos mit: ohne Noten in der Orgel bleibt es ganz still.
    const kette = { ...mit, tracks: [{ ...orgel({ sidechain: { ...KETTE, source: "b" } }) }, mit.tracks[1], mit.tracks[2]] }, stumm = { ...kette, patterns: { m: muster([], [], 5760) } }
    const [kids, k] = await bild(kette); out.kette = kids; out.weicht = abstand(a, k); out.nurAusloeser = laut((await bild(stumm))[1])
    const eis = async (s) => (await freezeTrack(s, s.tracks[0], SR, loadBank, undefined, store)).pieces.map((x) => [x.at, seiten({ getChannelData: (i) => x.buffer.getChannelData(Math.min(i, x.buffer.numberOfChannels - 1)) })])
    const [e, f] = [await eis(ohne), await eis(mit)]; out.eis = e.length === f.length ? Math.max(...e.map(([at, x], i) => (at === f[i][0] ? abstand(x, f[i][1]) : 0))) : 0; return out
  },
  /** Langer Song, 8 MIDI- und 4 Audiospuren. Jede Audiospur hat ihre eigene Datei mit 300 s in Mono, für 10 Minuten zweimal hintereinander. */
  async lang(minuten, rate, spuren) {
    const takte = minuten * 30, noten = Array.from({ length: takte * 8 }, (_, i) => [i * 240, 220, 48 + ((i * 7) % 24), 90]), m = muster(noten, [], takte * 1920)
    const teile = [{ id: "b", pattern_id: "m", tick_start: 0, length: takte * 1920, offset: 0, mute: false }], store = lager(rate, Object.fromEntries([0, 1, 2, 3].map((i) => [`lang${i}.wav`, [300, (t) => 0.3 * Math.sin(2 * Math.PI * (200 + 50 * i) * t)]])))
    const midi = Array.from({ length: 8 }, (_, i) => spur(`m${i}`, "m", { program: i * 8 }, { parts: teile, gain_db: -12, sends: { reverb: 0.1 } }))
    const ton = Array.from({ length: 4 }, (_, i) => sp(`a${i}`, { gain_db: -12, clips: Array.from({ length: minuten / 5 }, (_, k) => clip(`lang${i}.wav`, { t_start: k * 300, src_end: 300, fade_in: 1, fade_out: 1 })) }))
    const s = lied([...(spuren === "audio" ? [] : midi), ...(spuren === "midi" ? [] : ton)], { m }); await store.load(s); await loadBank("builtin")
    if ((await store.missing(s)).length > 0) throw new Error("Dateien fehlen")
    await window.vorher?.()
    const t = performance.now(), b = await renderOffline(s, { from: 0, to: minuten * 60, sampleRate: rate }, loadBank, undefined, store), sekunden = +((performance.now() - t) / 1000).toFixed(1)
    const ende = b.getChannelData(0).subarray(Math.round((minuten * 60 - 5) * rate)); return { sekunden, mb: Math.round((b.length * 8) / 2 ** 20), ende: db(rms(ende, 0, 2 * rate)) }
  },
}
window.bereit = true
