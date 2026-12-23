// Prüfseite für test_midi_browser.py: Zugriff auf MIDI-Geräte, Zustände und Zeit.
import { attachDevices, connect, disconnect, useMidi } from "/frontend/studio/midi/access"
import { audioTime } from "/frontend/studio/midi/clock"
import { parseMidi } from "/frontend/studio/midi/messages"

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const lage = () => { const { state, broken, devices } = useMidi.getState(); return { state, broken, devices } }
const got = []
attachDevices({
  message: (device, bytes, stamp) => got.push(...parseMidi(bytes, stamp).messages.map((m) => ({ ...m.event, von: device.name }))),
  gone: (id) => got.push({ type: "weg", von: id }),
})

function geraet(id, name) {
  const p = { id, name, type: "input", state: "connected", onmidimessage: null, open: async () => p, close: async () => p }
  return Object.assign(p, { spiele: (bytes, timeStamp = performance.now()) => p.onmidimessage?.({ data: Uint8Array.from(bytes), timeStamp }) })
}
const zugriff = (...ports) => ({ inputs: new Map(ports.map((p) => [p.id, p])), outputs: new Map(), onstatechange: null })

window.run = {
  /** Der Browser antwortet selbst, nichts ist nachgebildet. Dazu, was er roh sagt. */
  async echt() {
    const vorher = lage().state
    let roh = "ok"
    try { await navigator.requestMIDIAccess({ sysex: false }) } catch (e) { roh = e.name }
    await connect()
    return { vorher, ...lage(), roh, erlaubt: document.featurePolicy?.allowsFeature("midi") ?? null }
  },
  async nachgebildet() {
    const a = geraet("a", "Klavier"), b = geraet("b", "<img src=x onerror=alert(1)>"), z = zugriff(a)
    let gefragt
    navigator.requestMIDIAccess = async (o) => { gefragt = o; return z }
    const frage = connect(), dabei = lage().state
    await frage
    const namen = () => lage().devices.map((d) => d.name), listen = [namen()]
    a.spiele([0x90, 60, 100, 0xf8, 0xb0, 1, 64])
    z.inputs.set("b", b); z.onstatechange({ port: b }); listen.push(namen())
    b.spiele([0x99, 36, 90])
    a.state = "disconnected"; z.onstatechange({ port: a }); listen.push(namen())
    a.spiele([0x80, 60, 0])
    disconnect()
    return { gefragt, dabei, listen, danach: lage().state, got: got.map(({ time, ...e }) => e) }
  },
  /** Alle 25 ms ein Ereignis, bis zu 20 ms verspätet zugestellt. Wie weit weicht die Audio-Zeit vom Gleichmaß ab? */
  async uhr(ersatz) {
    const ctx = new AudioContext()
    await ctx.resume(); await wait(500)
    const c = ersatz ? { get currentTime() { return ctx.currentTime }, get state() { return ctx.state }, baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency } : ctx
    const start = performance.now(), punkte = []
    for (let i = 0; i < 120; i++) {
      const stamp = start + i * 25
      await wait(Math.max(0, stamp - performance.now()) + (i * 7) % 20)
      const vor = ctx.currentTime, jetzt = performance.now()
      punkte.push({ s: audioTime(c, stamp) - (stamp - start) / 1000, hinter: vor - (audioTime(c, stamp) + (jetzt - stamp) / 1000) })
    }
    const s = punkte.map((p) => p.s), mitte = [...s].sort((x, y) => x - y)[60]
    const latenz = ctx.outputLatency
    const ms = (x) => +(x * 1000).toFixed(2)
    await ctx.suspend()
    const steht = audioTime(ctx, performance.now()) === ctx.currentTime
    await ctx.close()
    return { schlimmste: ms(Math.max(...s.map((x) => Math.abs(x - mitte)))), drift: ms(s.slice(-20).reduce((x, y) => x + y) / 20 - s.slice(0, 20).reduce((x, y) => x + y) / 20),
      hinter: ms(punkte.map((p) => p.hinter).sort((x, y) => x - y)[60]), latenz: ms(latenz), steht }
  },
}
window.bereit = true
