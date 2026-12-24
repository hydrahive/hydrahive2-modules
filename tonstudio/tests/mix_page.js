// Prüfseite für test_mix_browser.py: Gruppen und Summe, live und im Render. Alle Klänge entstehen hier.
import { freezeTrack } from "/frontend/engine/freeze"
import { renderOffline } from "/frontend/engine/offline"
import { decoder, SampleStore } from "/frontend/engine/samples"
import { loadBank, muster, rms, spur, SR, wait } from "/audio_tools.js"
import { aufbau, lied, start } from "/transport_page.js"

export function wav(seconds, f) {
  const n = Math.round(seconds * SR), v = new DataView(new ArrayBuffer(44 + 2 * n)), text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, "RIFF"); v.setUint32(4, 36 + 2 * n, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, 2 * n, true)
  for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, 32767 * f(i / SR), true)
  return v.buffer
}
const HZ = 440
export const lager = () => new SampleStore(async () => wav(6, (t) => 0.4 * Math.sin(2 * Math.PI * HZ * t)), decoder(SR))
const db = (x) => +(20 * Math.log10(x || 1e-10)).toFixed(2)
const lang = [{ id: "b", pattern_id: "m", tick_start: 0, length: 5760, offset: 0, mute: false }]
/** Immer dasselbe Objekt: Sonst gälte jeder Stand als neue Noten. */
const NOTEN = { m: muster([[0, 5700, 69, 110]], [], 5760) }
const PAD = { source_rel: "ton.wav", start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 }
const loop = { source_rel: "ton.wav", start_s: 0, end_s: 2, bars: 1, gain_db: 0 }
export const audio = (more) => ({ id: "a", name: "a", kind: "audio", role: "full", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], clips: [], ...more })
const ARTEN = {
  midi: () => spur("a", "m", { program: 16 }, { parts: lang }),
  eis: () => spur("a", "m", { program: 16 }, { parts: lang, frozen: true }),
  sample: () => spur("a", "m", {}, { parts: lang, pads: { 69: PAD } }),
  clip: () => audio({ clips: [{ id: "c", source_rel: "ton.wav", t_start: 0, src_start: 0, src_end: 6, gain_db: 0, fade_in: 0, fade_out: 0 }] }),
  // So kommt ein Loop vom Launchpad beim Motor an (studio/liveAudio.ts)
  loop: () => audio({ slots: { A: loop }, lane: { spans: [{ from: 0, to: Infinity, origin: 0, loop }], window: { from: 0, to: 19200 } } }),
}
function song(art, { gruppe, pan = 0, summe = 0, drin = true } = {}) {
  const groups = gruppe === undefined ? undefined : [{ id: "g", name: "", color: null, mute: false, solo: false, gain_db: gruppe, pan }, { id: "h", name: "", color: null, mute: false, solo: false }]
  return lied([{ ...ARTEN[art](), ...(groups && drin && { group: "g" }) }, spur("z", null, {}, groups && { group: "h" })], NOTEN, { groups, master: { gain_db: summe, loudness_lufs: -14 } })
}
const seiten = ([l, r], a = 0.8, b = 1.6) => [l, r].map((d) => db(rms(d, Math.round(a * SR), Math.round(b * SR))))
const kanaele = (b) => [b.getChannelData(0), b.getChannelData(1)]

async function live(s, store, sekunden, dabei) {
  const a = await aufbau(s, undefined, store)
  if (s.tracks[0].frozen) a.t.setFrozen([await freezeTrack(s, s.tracks[0], SR, loadBank, undefined, store)])
  await a.t.loaded()
  a.t.setOpenEnd(true)          // ein Loop allein hat kein Songende
  const at = await start(a, 0)
  const extra = await dabei?.(a, at)
  await a.bis(at + sekunden + 0.2)
  a.t.stop(); await wait(100)
  const ton = a.rec.cut(at, sekunden), fehlt = a.rec.missing()
  await a.ende()
  return { ton, extra, fehlt }
}

window.run = {
  /** Pegel links und rechts je Einstellung, dazu die Anzeigen von Spur, Gruppe und Summe */
  async pegel(art) {
    const store = lager(), faelle = { grund: {}, gruppe: { gruppe: -12 }, summe: { summe: -6 }, beide: { gruppe: -12, summe: -6 }, links: { gruppe: 0, pan: -1 }, draussen: { gruppe: -12, drin: false }, stumm: { gruppe: -60 } }
    const out = {}
    for (const [name, mix] of Object.entries(faelle)) {
      const s = song(art, mix), { ton, extra } = await live(s, store, 1.7, async (a, at) => {
        await a.bis(at + 1.2)
        return [a.t.level("a") ?? a.engine.level("a"), a.engine.busLevel("g"), a.engine.busLevel()].map(db)
      })
      out[name] = { live: seiten(ton), anzeige: extra }
      if (art === "clip" || (s.tracks[0].kind === "midi" && !s.tracks[0].frozen)) out[name].render = seiten(kanaele(await renderOffline(s, { from: 0, to: 1.7, sampleRate: SR }, loadBank, undefined, store)))
    }
    return out
  },

  /** Wechselt im Lauf mehrmals die Gruppe. Ein reiner Ton verrät jeden Sprung, Pegel in 5-ms-Fenstern jedes Doppel und jede Lücke. */
  async wechsel(art, ruhe = false) {
    const g = { gruppe: 0 }, staende = [song(art, { ...g, drin: false }), song(art, g), song(art, {}), song(art, g)]
    const { ton: [l], fehlt } = await live(song(art, g), lager(), 3, async (a, at) => {
      for (const [i, s] of (ruhe ? [] : staende).entries()) { await a.bis(at + 0.6 + i * 0.5); a.t.setSong(s) }
    })
    const n = Math.round(0.005 * SR), fenster = [], c = 2 * Math.cos((2 * Math.PI * HZ) / SR)
    for (let i = Math.round(0.4 * SR); i + n < 2.9 * SR; i += n) fenster.push(rms(l, i, i + n))
    let sprung = 0
    for (let i = Math.round(0.4 * SR); i < 2.9 * SR; i++) sprung = Math.max(sprung, Math.abs(l[i] - c * l[i - 1] + l[i - 2]))
    return { min: db(Math.min(...fenster)), max: db(Math.max(...fenster)), sprung, fehlt }
  },

  /** Gegenprobe zu `wechsel`: Mit einer leisen Gruppe hört man, dass die Spur wirklich umgehängt wird. Pegel vor und nach jedem Wechsel */
  async umgehaengt(art) {
    const g = { gruppe: -12 }
    const { ton } = await live(song(art, g), lager(), 2, async (a, at) => {
      await a.bis(at + 0.6); a.t.setSong(song(art, { ...g, drin: false }))
      await a.bis(at + 1.2); a.t.setSong(song(art, g))
    })
    return [[0.3, 0.55], [0.8, 1.15], [1.5, 1.9]].map(([a, b]) => seiten(ton, a, b)[0])
  },

  /** Summe ganz zu: Der Song schweigt, der Klick ist noch da. */
  async klick() {
    const a = await aufbau(song("midi", { summe: -60 }), { on: true, gainDb: 0, countInBars: 0 })
    const at = await start(a, 0)
    await a.bis(at + 1.3); a.t.stop(); await wait(100)
    const spitze = ([l]) => db(l.reduce((m, v) => Math.max(m, Math.abs(v)), 0)), o = { song: spitze(a.rec.cut(at, 1.1)), klick: spitze(a.recKlick.cut(at, 1.1)) }
    await a.ende()
    return o
  },
}
