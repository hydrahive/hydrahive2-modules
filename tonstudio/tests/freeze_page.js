// Prüfseite für test_freeze_browser.py: Einfrieren rechnen, abspielen und messen.
import { freezeTrack, renderBytes } from "/frontend/engine/freeze"
import { loadBank, muster, SR, spur, wait } from "/audio_tools.js"
import { lied } from "/transport_page.js"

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

window.run = {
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
