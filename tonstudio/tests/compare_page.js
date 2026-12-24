// Prüfseite für test_compare_browser.py: Vorlage und Fassung im echten Worker messen, die Seite läuft dabei weiter.
import { compareSounds } from "/frontend/engine/compareSounds"

const SR = 48000
/** Töne im Wechsel, `spaet` in Sekunden, `laut` als Faktor */
function klang(sekunden, spaet = 0, laut = 1) {
  const b = new AudioBuffer({ numberOfChannels: 2, length: SR * sekunden, sampleRate: SR }), d = new Float32Array(b.length)
  for (let k = 0, zeit = 0.3; zeit < sekunden - 1; k++, zeit += 0.2 + ((k * k * 7) % 5) * 0.09) {
    const w = (2 * Math.PI * 220 * 2 ** (((k * k * 5) % 12) / 12)) / SR, von = Math.round((zeit + spaet) * SR)
    for (let i = 0; i < SR * 0.25; i++) d[von + i] += 0.3 * laut * Math.exp((-12 * i) / SR) * Math.sin(w * i)
  }
  b.copyToChannel(d, 0); b.copyToChannel(d, 1)
  return b
}
window.run = {
  /** `luecke`: So lange kam die Seite nach dem Absenden höchstens nicht zum Zug, in ms */
  async messen(sekunden) {
    const a = klang(sekunden), b = klang(sekunden, 0.05, 0.5)
    let zuletzt = 0, luecke = 0
    const t0 = performance.now(), lauf = compareSounds(a, b), absenden = performance.now() - t0
    zuletzt = performance.now()
    const uhr = setInterval(() => { const jetzt = performance.now(); luecke = Math.max(luecke, jetzt - zuletzt); zuletzt = jetzt }, 5)
    const o = await lauf
    clearInterval(uhr)
    return { ...o, ms: performance.now() - t0, absenden, luecke }
  },
  /** Nach 50 ms abbrechen: So viele ms später ist der Aufruf zu Ende. */
  async abbrechen(sekunden) {
    const a = klang(sekunden), stop = new AbortController(), lauf = compareSounds(a, a, stop.signal).then(() => "fertig", (e) => e.name)
    await new Promise((r) => setTimeout(r, 50))
    const t0 = performance.now()
    stop.abort()
    return { ende: await lauf, ms: performance.now() - t0 }
  },
}
window.bereit = true
