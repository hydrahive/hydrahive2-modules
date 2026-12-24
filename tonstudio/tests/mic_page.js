// Prüfseite für test_mic_browser.py: Mikrofon öffnen, aufnehmen, mithören. Als Mikrofon dient das künstliche von Chromium oder ein ausgerechneter Ton.
import { MicError } from "/frontend/engine/micErrors"
import { connectMicrophone } from "/frontend/engine/micInput"
import { listMicrophones, MIC_DEFAULTS, Microphone, openMicrophone } from "/frontend/engine/microphone"
import { cutTake, takeDelay } from "/frontend/engine/takeAudio"
import { tempoClock } from "/frontend/core/time"

const wait = (ms) => new Promise((go) => { setTimeout(go, ms) })
const HZ = 997, LAUT = 0.5
const code = (e) => (e instanceof MicError ? e.code : e === null ? null : String(e))
/** Alles auf dem Band als Zahlen, je Kanal */
function werte(tape) {
  const d = tape.read(0, tape.frames), sides = Array.from({ length: tape.channels }, () => new Float32Array(tape.frames))
  for (let i = 0, at = 0; i < tape.frames; i++) for (const s of sides) { s[i] = ((d[at] | (d[at + 1] << 8) | (d[at + 2] << 16)) << 8) / 2 ** 31; at += 3 }
  return sides
}
/** Ein Sinus erfüllt x[i+1] + x[i-1] = 2cos(w)·x[i]. Fehlt, doppelt oder springt etwas, bricht das genau dort. */
function brueche(x, rate, hz = HZ) {
  const k = 2 * Math.cos((2 * Math.PI * hz) / rate); let erstes = 0; while (erstes < x.length && Math.abs(x[erstes]) < 0.01) erstes++
  const orte = []; for (let i = erstes + 200; i < x.length - 1; i++) if (Math.abs(x[i + 1] + x[i - 1] - k * x[i]) > 1e-4) orte.push(i)
  return { ab: erstes, orte: orte.length, erste: orte.slice(0, 5) }
}
async function kontext(rate) { const ctx = new AudioContext({ sampleRate: rate }); await ctx.resume(); return ctx }
/** Ersatz-Mikrofon mit einem Klang, den der Test kennt */
function ersatz(ctx, kanaele = 1) {
  const ziel = new MediaStreamAudioDestinationNode(ctx, { channelCount: kanaele })
  return { ziel, mic: new Microphone(ziel.stream, kanaele === 2) }
}
const klick = () => new Promise((go) => { document.querySelector("button").addEventListener("click", go, { once: true }) })
let offen = null

window.run = {
  async lueckenlos(sekunden, kanaele, last) {
    const ctx = await kontext(48000), { ziel, mic } = ersatz(ctx, kanaele), mischer = new ChannelMergerNode(ctx, { numberOfInputs: kanaele })
    const toene = Array.from({ length: kanaele }, (_, i) => { const o = new OscillatorNode(ctx, { frequency: HZ * (i + 1) }), g = new GainNode(ctx, { gain: LAUT }); o.connect(g).connect(mischer, 0, i); return o })
    mischer.connect(ziel); toene.forEach((o) => o.start())
    const input = await connectMicrophone(ctx, mic); await wait(600)
    const auf = input.record(), ab = ctx.currentTime
    // Die Seite selbst ist beschäftigt, wie beim Zeichnen: Das darf der Aufnahme nichts tun.
    const ende = performance.now() + sekunden * 1000
    while (performance.now() < ende) { if (last) { const t = performance.now(); while (performance.now() - t < 120) { /* rechnet */ } } await wait(80) }
    const fehler = await auf.finish(), x = werte(auf.tape), pegel = input.level(); await input.close()
    const o = { fehler: code(fehler), sekunden: auf.tape.frames / 48000, vorlauf: ab - auf.tape.startFrame / 48000, gaps: auf.tape.gaps, brueche: x.map((s, i) => brueche(s, 48000, HZ * (i + 1))), spitze: Math.max(...x.map((s) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0))), pegel }
    mic.close(); await ctx.close(); return o
  },
  /** Schläge zu bekannten Zeiten: So viel später stehen sie auf dem Band, und wo sie nach `cutTake` im Song liegen */
  async versatz() {
    const ctx = await kontext(48000), { ziel, mic } = ersatz(ctx), input = await connectMicrophone(ctx, mic); await wait(600)
    const auf = input.record(), t0 = ctx.currentTime + 0.3, spaeter = []
    const puffer = new AudioBuffer({ length: 480, sampleRate: 48000 }); puffer.getChannelData(0)[0] = 0.9
    for (let i = 0; i < 6; i++) { const q = new AudioBufferSourceNode(ctx, { buffer: puffer }); q.connect(ziel); q.start(t0 + i * 0.4) }
    await wait(3000); await auf.finish(); const [x] = werte(auf.tape), start = auf.tape.startFrame
    for (let i = 0; i < 6; i++) { let best = 0, bei = 0; const soll = Math.round((t0 + i * 0.4) * 48000) - start; for (let k = soll - 2400; k < soll + 9600; k++) if (Math.abs(x[k]) > best) { best = Math.abs(x[k]); bei = k } spaeter.push(+(((bei - soll) / 48000) * 1000).toFixed(2)) }
    const weg = spaeter[0] / 1000, clock = tempoClock([{ tick: 0, bpm: 120 }])
    // Der Song läuft ab t0 bei Sekunde 4. Der gemessene Weg gleicht hier aus, was am Gerät `takeDelay` ausgleicht.
    const [teil] = cutTake(auf.tape, { spans: [{ at: t0, until: t0 + 2.4, second: 4, clock, jump: false }], start: t0, end: t0 + 2.4, clock, delay: weg })
    let erster = teil.from; while (Math.abs(x[erster]) < 0.1) erster++
    const o = { spaeter, second: teil.second, laenge: teil.frames / 48000, ersterMs: ((erster - teil.from) / 48) , missing: teil.missing, gemeldet: takeDelay({ base: ctx.baseLatency, output: ctx.outputLatency }) }
    await input.close(); mic.close(); await ctx.close(); return o
  },
  /** Künstliches Mikrofon des Browsers: Es piept einmal je Sekunde. */
  async oeffnen(mehr = {}) {
    await klick()
    const vorher = await listMicrophones(); let mic
    try { mic = await openMicrophone({ ...MIC_DEFAULTS, ...mehr }) } catch (e) { return { fehler: code(e) } }
    const ctx = await kontext(48000), input = await connectMicrophone(ctx, mic), auf = input.record(); let laut = 0
    for (let i = 0; i < 25; i++) { await wait(100); laut = Math.max(laut, input.level()) }
    const { echoCancellation, noiseSuppression, autoGainControl } = mic.settings, spuren = mic.stream.getTracks()
    const vor = spuren.map((t) => t.readyState); const ende = auf.finish(); await ende; await input.close(); mic.close()
    const o = { vorher: vorher.length, namen: (await listMicrophones()).filter((d) => d.label).length, kanaele: mic.channels, laut, sekunden: auf.tape.frames / 48000, gaps: auf.tape.gaps.length, filter: [echoCancellation, noiseSuppression, autoGainControl], vor, nach: spuren.map((t) => t.readyState), stumm: input.level() }
    await ctx.close(); return o
  },
  /** Playwright zählt seinen Aufruf als Klick. Der gilt fünf Sekunden. */
  async ohneKlick() { await wait(5500); return openMicrophone().then(() => "offen", code) },
  async abgebrochen() { await klick(); const stopp = new AbortController(), v = openMicrophone(MIC_DEFAULTS, stopp.signal).then(() => "offen", code); stopp.abort(); return v },
  /** Öffnet und nimmt auf, bis Python den Zugriff entzieht */
  async beginnen() { await klick(); const mic = await openMicrophone(), ctx = await kontext(48000), input = await connectMicrophone(ctx, mic); offen = { mic, ctx, input, auf: input.record(), gemeldet: [] }; mic.onClose((e) => offen.gemeldet.push(code(e))); input.setMonitor(true); await wait(1500); return mic.closed },
  async abgezogen() {
    const { mic, ctx, input, auf, gemeldet } = offen, fehler = await Promise.race([auf.done, wait(5000).then(() => "nichts gemeldet")]); await wait(100)
    const o = { fehler: code(fehler), gemeldet, zu: mic.closed, spuren: mic.stream.getTracks().map((t) => t.readyState), mithoeren: input.monitoring, sekunden: auf.tape.frames / 48000, neu: code(await input.record().done) }
    await input.close(); await ctx.close(); return o
  },
  /** Welche Verbindungen das Mithören legt und wieder löst, und dass nur der Ausgang des Kontexts erreicht wird */
  async mithoeren() {
    const ctx = await kontext(48000), { ziel, mic } = ersatz(ctx), an = [], alt = AudioNode.prototype.connect
    new OscillatorNode(ctx).connect(ziel)
    AudioNode.prototype.connect = function (to, ...r) { an.push([this.constructor.name, to === ctx.destination ? "Ausgang" : to.constructor.name]); return alt.call(this, to, ...r) }
    try {
      const input = await connectMicrophone(ctx, mic), aus = input.monitoring, vorgabe = [...an]; input.setMonitor(true); const mit = an.slice(vorgabe.length); input.setMonitor(false)
      const o = { aus, vorgabe, mit, danach: input.monitoring }; await input.close(); input.setMonitor(true); o.nachSchluss = input.monitoring; mic.close(); return o
    } finally { AudioNode.prototype.connect = alt; await ctx.close() }
  },
  /** Volles Band, Schließen mitten in der Aufnahme, Ende in der Zukunft */
  async enden() {
    const ctx = await kontext(48000), { ziel, mic } = ersatz(ctx), o = new OscillatorNode(ctx, { frequency: HZ }); o.connect(ziel); o.start()
    let input = await connectMicrophone(ctx, mic); await wait(600)
    const voll = input.record(48000 * 3), warum = code(await voll.done), zweite = input.record(), bis = ctx.currentTime + 0.4; await zweite.finish(bis)
    const reicht = (zweite.tape.startFrame + zweite.tape.frames) / 48000 - bis, dritte = input.record(); await wait(300); const t = ctx.currentTime; await input.close()
    const out = { warum, voll: voll.tape.frames, reicht, dritte: code(await dritte.done), fehlt: t - (dritte.tape.startFrame + dritte.tape.frames) / 48000, offen: !mic.closed }
    mic.close(); await ctx.close(); return out
  },
}
window.bereit = true
