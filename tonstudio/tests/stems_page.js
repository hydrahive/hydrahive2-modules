// Prüfseite für test_stems_browser.py: Summe der Einzelspuren gegen den Mix ohne Summe, Wert für Wert.
import { stretchSound } from "/frontend/engine/stretchSound"
import { DEFAULTS } from "/frontend/edit/effectModel"
import { renderOffline } from "/frontend/engine/offline"
import { decodedLimit, decoder, SampleStore } from "/frontend/engine/samples"
import { stemsAtOnce } from "/frontend/engine/stemPlan"
import { renderStems } from "/frontend/engine/stems"
import { loadBank, muster, spur, wait } from "/audio_tools.js"
import { audio, wav } from "/mix_page.js"
import { lied } from "/transport_page.js"

const RATE = 48000, ENDE = 9
const db = (x) => +(20 * Math.log10(x || 1e-10)).toFixed(1)
const KLAENGE = { "steigt.wav": [6, (t) => 0.4 * Math.sin(2 * Math.PI * (300 * t + 60 * t * t))], "schlag.wav": [0.1, (t) => 0.8 * Math.sin(2 * Math.PI * 200 * t)], "ton.wav": [6, (t) => 0.3 * Math.sin(2 * Math.PI * 1000 * t)] }
const lager = () => new SampleStore(async (q) => wav(...KLAENGE[q]), decoder(RATE), undefined, stretchSound)
let nr = 0
const clip = (source_rel, more) => ({ id: `c${nr++}`, source_rel, t_start: 0, src_start: 0, src_end: KLAENGE[source_rel][0], gain_db: 0, fade_in: 0, fade_out: 0, ...more })
const ton = (id, more) => ({ ...audio({ clips: [clip("steigt.wav", { t_start: 0.5, src_start: 1, src_end: 4.5, gain_db: -3, fade_in: 0.8, fade_out: 1.2 })], ...more }), id, name: id })
const schlaege = (id, more) => ton(id, { clips: [0.5, 1, 1.75, 3].map((t_start) => clip("schlag.wav", { t_start })), ...more })
const orgel = (id, more) => spur(id, "n", { program: 16 }, more)
const beat = (id, more) => spur(id, "d", { drums: true }, more)
const NOTEN = muster(Array.from({ length: 24 }, (_, i) => [i * 240, 200, 48 + ((i * 7) % 24), 100]))
const BEAT = muster(Array.from({ length: 24 }, (_, i) => [i * 240, 60, i % 2 ? 38 : 36, 110]))
const an = (name, more) => ({ [name]: { ...DEFAULTS[name], on: true, ...more } })
const EQ = an("eq", { low: { ...DEFAULTS.eq.low, gain_db: 9 }, high: { ...DEFAULTS.eq.high, gain_db: -8 } })
const PRESSE = an("compressor", { threshold_db: -30, ratio: 8, gain_db: 6 }), ZERRE = an("distortion", { drive_db: 24 })
const kette = (source) => ({ on: true, source, pitch: null, amount_db: 18, attack_ms: 5, release_ms: 150 })
const kurve = (param, ...values) => ({ param, on: true, points: values.map((value, i) => ({ tick: i * 1440, value })) })
const gruppe = (id, more) => ({ id, name: `Gruppe ${id}`, color: null, mute: false, solo: false, ...more })
/** Regler, Kurve und Limiter der Summe stehen immer an: Nichts davon darf in eine Einzelspur. */
const SUMME = { gain_db: 7, loudness_lufs: -14, limiter: { on: true, ceiling_db: -12, release_ms: 100 }, automation: [kurve("gain_db", 0, -20)] }
const song = (tracks, groups = [], more = {}) => lied(tracks, { n: NOTEN, d: BEAT }, { groups, master: SUMME, ...more })
const paar = (more) => [orgel("o", { group: "g" }), schlaege("s", { group: "g" }), ton("a", more)]
const FAELLE = {
  /** Zwei Clips mit eigenem Tempo aus derselben Datei, dazu einer ohne */
  tempo: () => song([ton("a", { clips: [clip("steigt.wav", { src_end: 2.4, tempo: 0.8 })] }), ton("b", { clips: [clip("steigt.wav", { t_start: 0.5, src_start: 2, src_end: 5, tempo: 1.25 })] }), ton("c")], []),
  midi: () => song([orgel("o"), beat("b"), spur("k", "n", { program: 0 }, { pan: -0.6, gain_db: -4 })]),
  clips: () => song([ton("a", { pan: 0.4 }), schlaege("s")]),
  effekte: () => song([orgel("o", { effects: { ...an("filter", { freq: 900 }), ...EQ, ...an("chorus") } }), beat("b", { effects: { ...PRESSE, ...ZERRE } }), ton("a", { effects: { ...ZERRE, ...an("chorus") } })]),
  gruppe_eq: () => song(paar(), [gruppe("g", { gain_db: -5, pan: 0.5, effects: { ...EQ, ...an("chorus") }, sends: { reverb: 0.3 } })]),
  gruppe_presse: () => song(paar(), [gruppe("g", { effects: PRESSE })]),
  gruppe_zerre: () => song(paar(), [gruppe("g", { effects: ZERRE, sends: { echo: 0.4 } })]),
  hall: () => song([orgel("o", { sends: { reverb: 0.6 } }), schlaege("s", { sends: { reverb: 0.4 } })], [], { returns: { reverb: { length_s: 1.5, predelay_ms: 30, damping_hz: 5000, gain_db: 3 } } }),
  echo: () => song([orgel("o", { sends: { echo: 0.6 } }), schlaege("s", { sends: { echo: 0.5 } })], [], { tempo_map: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 90 }], returns: { echo: { note: "1/8d", ping_pong: true, feedback: 0.6, damping_hz: 4000, gain_db: 0 } } }),
  kette: () => song([orgel("o", { sidechain: kette("s") }), schlaege("s", { mute: true, effects: ZERRE }), ton("a", { sidechain: kette("b"), group: "g" }), beat("b"), ton("z", { group: "g", pan: -1 })], [gruppe("g", { sidechain: kette("s") })]),
  kurven: () => song([orgel("o", { group: "g", sends: { reverb: 0.2 }, automation: [kurve("gain_db", -20, 0, -9), kurve("sends.echo", 0, 0.8)] }), ton("a", { group: "g", automation: [kurve("pan", -1, 1)] })],
    [gruppe("g", { effects: an("filter"), automation: [kurve("gain_db", 0, -12, 3), kurve("effects.filter.freq", 300, 8000)] })]),
  stumm: () => song([orgel("o"), beat("b", { mute: true, sends: { reverb: 1 } }), ton("a", { group: "g" }), schlaege("s")], [gruppe("g", { mute: true })]),
  solo: () => song([orgel("o"), beat("b", { solo: true }), ton("a", { group: "g" }), ton("z", { group: "g", mute: true }), schlaege("s")], [gruppe("g", { solo: true, effects: PRESSE })]),
}
FAELLE.alles = () => song([
  orgel("o", { group: "eq", sends: { echo: 0.3 }, automation: [kurve("gain_db", -14, 0, -6)], sidechain: kette("b") }), ton("a", { group: "eq", sends: { reverb: 0.4 }, effects: an("chorus") }),
  beat("b", { group: "presse" }), schlaege("s", { group: "presse", sends: { reverb: 0.2 } }), spur("k", "n", { program: 0 }, { pan: 0.7, effects: PRESSE, sidechain: kette("m") }), schlaege("m", { mute: true }),
  spur("e", "n", { program: 48 }, { sends: { reverb: 0.5, echo: 0.1 } })],
[gruppe("eq", { gain_db: -3, effects: EQ, sidechain: kette("m") }), gruppe("presse", { effects: { ...PRESSE, ...ZERRE }, sends: { reverb: 0.1 }, automation: [kurve("gain_db", 0, -8)] })])

const BEREICH = { from: 0, to: ENDE, sampleRate: RATE }
const seiten = (b) => [b.getChannelData(0), b.getChannelData(1)]
/** Der Mix, bei dem an der Summe nichts eingestellt ist. Von Hand gebaut, damit `withoutMaster` nicht sich selbst prüft. */
const mix = async (s, bereich = BEREICH) => seiten(await renderOffline({ ...s, master: { gain_db: 0, loudness_lufs: -14 } }, bereich, loadBank, undefined, lager()))
const spitze = (sides) => sides.reduce((m, d) => d.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0)
/** Größter Unterschied zweier Klänge in dB unter der Spitze von `a` */
const abstand = (a, b) => db(spitze(a.map((d, k) => d.map((v, i) => v - b[k][i]))) / spitze(a))
async function einzeln(s, options, bereich = BEREICH) {
  const teile = []
  await renderStems(s, bereich, loadBank, ({ sides, ...stem }) => { teile.push({ ...stem, sides: sides.map((d) => d.slice()) }) }, { samples: lager(), ...options })
  return teile
}
const summe = (teile, n) => [0, 1].map((k) => { const out = new Float32Array(n); for (const { sides } of teile) sides[k].forEach((v, i) => { out[i] += v }); return out })

window.run = {
  faelle: () => Object.keys(FAELLE),
  /** `gleich`: zweimal derselbe Mix. `summe`: Einzelspuren gegen den Mix. `ohne`: dasselbe, wenn jeweils eine fehlt */
  async vergleich(fall, options, von = 0) {
    const s = FAELLE[fall](), bereich = { ...BEREICH, from: von }, a = await mix(s, bereich), b = await mix(s, bereich), teile = await einzeln(s, options, bereich), n = a[0].length
    return {
      pegel: db(spitze(a)), gleich: abstand(a, b), summe: abstand(a, summe(teile, n)), ohne: teile.map((t) => abstand(a, summe(teile.filter((x) => x !== t), n))),
      namen: teile.map((t) => [t.kind, t.id, t.trackIds.join("+")]), pegelJe: teile.map((t) => db(spitze(t.sides))), laengen: [...new Set(teile.flatMap((t) => t.sides.map((d) => d.length)))], n,
    }
  },
  /** Warum die Gruppe eine Datei bleibt: jede Spur für sich durch denselben Effekt */
  async getrennt(fall) {
    const s = FAELLE[fall](), [g] = s.groups
    const allein = { ...s, groups: s.tracks.map((t) => ({ ...g, id: `g-${t.id}` })), tracks: s.tracks.map((t) => (t.group ? { ...t, group: `g-${t.id}` } : t)) }
    const a = await mix(s); return abstand(a, summe(await einzeln(allein), a[0].length))
  },
  /** Reihenfolge, Warten auf den Abnehmer, gekürzte Länge und Fortschritt */
  async ablauf() {
    const log = [], anteile = []
    await renderStems(FAELLE.midi(), BEREICH, loadBank, async ({ id, index, count, sides }) => { log.push(["an", id, index, count, sides[0].length]); await wait(50); log.push(["ab", id]) }, { samples: lager(), atOnce: 2, frames: 1000, progress: (x) => anteile.push(x) })
    return { log, steigt: anteile.every((x, i) => i === 0 || x >= anteile[i - 1]), letzter: anteile.at(-1), rahmen: document.querySelectorAll("iframe").length }
  },
  /** Abbruch beim Rechnen, beim Abgeben oder durch einen Fehler des Abnehmers */
  async abbruch(wann) {
    const stopp = new AbortController(), da = []; let fehler = null
    if (wann === "vorher") stopp.abort()
    if (wann === "rechnen") setTimeout(() => stopp.abort(), 150)
    const t = performance.now()
    await renderStems(FAELLE.alles(), { ...BEREICH, to: wann === "rechnen" ? 200 : 4 }, loadBank, ({ id }) => { da.push(id); if (wann === "abgeben") stopp.abort(); if (wann === "fehler") throw new Error("voll") }, { samples: lager(), signal: stopp.signal, atOnce: 2 }).catch((e) => { fehler = e.name === "Error" ? e.message : e.name })
    return { da, fehler, ms: performance.now() - t, rahmen: document.querySelectorAll("iframe").length }
  },
  /** Kein Ton, nichts zu tun */
  leer: async () => (await einzeln(song([orgel("o", { mute: true })]))).length,
  /** Viele Noten zugleich: Der Synthesizer hat je Instanz nur eine begrenzte Zahl Stimmen. */
  async stimmen(jeSpur) {
    const dicht = muster(Array.from({ length: jeSpur * 4 }, (_, i) => [Math.floor(i / jeSpur) * 960, 900, 30 + (i % jeSpur) * 2, 90]))
    const s = lied(Array.from({ length: 12 }, (_, i) => spur(`t${i}`, "n", { program: 48 }, { gain_db: -12 })), { n: dicht }), bereich = { ...BEREICH, to: 4 }
    const a = await mix(s, bereich); return { gleich: abstand(a, await mix(s, bereich)), einDurchgang: abstand(a, summe(await einzeln(s, { atOnce: 16 }, bereich), a[0].length)), mehrere: abstand(a, summe(await einzeln(s, { atOnce: 3 }, bereich), a[0].length)) }
  },
  /** 20 Spuren, wie sie vorkommen: 16 MIDI, 4 Audio, Gruppen, Hall, Echo. Zeit in Sekunden */
  async gross(minuten, nurMix, atOnce) {
    const teil = [{ id: "p", pattern_id: "n", tick_start: 0, length: minuten * 57600, offset: 0, mute: false }], store = lager(), sekunden = minuten * 60
    const s = song([...Array.from({ length: 16 }, (_, i) => spur(`m${i}`, "n", { program: i * 8 }, { gain_db: -12, parts: teil, group: i < 4 ? "g" : undefined, sends: i % 2 ? { reverb: 0.2 } : { echo: 0.1 }, effects: i % 4 ? {} : EQ })),
      ...Array.from({ length: 4 }, (_, i) => ton(`a${i}`, { gain_db: -12, clips: Array.from({ length: Math.floor(sekunden / 6) }, (_, k) => clip("steigt.wav", { t_start: k * 6 })) }))], [gruppe("g", { effects: EQ })])
    const bereich = { from: 0, to: sekunden, sampleRate: RATE }, t = performance.now(); let dateien = 0, bytes = 0, still = 0
    if (nurMix) await renderOffline(s, bereich, loadBank, undefined, store)
    else await renderStems(s, bereich, loadBank, async ({ sides }) => { dateien++; bytes += sides[0].byteLength * 2; if (spitze(sides.map((d) => d.subarray(0, RATE * 5))) < 0.001) still++; await wait(0) }, { samples: store, atOnce })
    return { sekunden: +((performance.now() - t) / 1000).toFixed(1), dateien, mb: Math.round(bytes / 2 ** 20), still, atOnce: atOnce ?? stemsAtOnce(sekunden * RATE, decodedLimit()), geraet: navigator.deviceMemory }
  },
}
window.bereit = true
