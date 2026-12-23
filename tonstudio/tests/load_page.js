// Prüfseite für test_load_browser.py: Zeitgeber aus dem Worker und ein großer Song unter Last.
import { intervalTicker, workerTicker } from "/frontend/engine/ticker"
import { wait } from "/audio_tools.js"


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
}
window.bereit = true
