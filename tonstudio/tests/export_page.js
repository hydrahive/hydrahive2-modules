// Prüfseite für test_export_browser.py: der echte Export-Store gegen einen nachgestellten Server. Alle Klänge entstehen hier.
import { measure, toTarget } from "/frontend/engine/master"
import { renderOffline } from "/frontend/engine/offline"
import { decodedLimit, decoder, SampleStore } from "/frontend/engine/samples"
import { cancelExport, startExport, useExport } from "/frontend/studio/export/exportStore"
import { setOtherMix, usePlayer } from "/frontend/studio/player"
import { useStudio } from "/frontend/studio/store"
import { loadBank, muster, spur, wait } from "/audio_tools.js"
import { audio } from "/mix_page.js"
import { lied } from "/transport_page.js"

const RATE = 48000, P = "/api/modules/tonstudio/projects/p"
let saat = 7
const rausch = () => ((saat = (saat * 16807) % 2147483647) / 2147483647) * 2 - 1
/** Schläge über einem Teppich: große Spitzen bei wenig Lautheit */
const schlag = (t) => 0.02 * Math.sin(2 * Math.PI * 330 * t) + (t % 0.5 < 0.004 ? 0.95 * Math.sin(2 * Math.PI * 1000 * t) : 0)
const KLAENGE = {
  "ton.wav": (t) => 0.1 * Math.sin(2 * Math.PI * 440 * t), "laut.wav": (t) => 0.95 * Math.sin(2 * Math.PI * 440 * t), "musik.wav": (t) => 0.12 * Math.sin(2 * Math.PI * 220 * t) + 0.25 * rausch() * Math.exp(-8 * (t % 0.5)),
  "schlag.wav": schlag, "spitz.wav": (t) => 0.99 * Math.sin(2 * Math.PI * 12000 * t + Math.PI / 4), "still.wav": () => 0,
}
function wav(seconds, f, channels = 1) {
  const n = Math.round(seconds * RATE), size = 2 * channels, v = new DataView(new ArrayBuffer(44 + size * n)), text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, "RIFF"); v.setUint32(4, 36 + size * n, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true)
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * size, true); v.setUint16(32, size, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, size * n, true)
  for (let i = 0; i < n; i++) { const w = Math.round(32767 * f(i / RATE)); for (let c = 0; c < channels; c++) v.setInt16(44 + size * i + 2 * c, w, true) }
  return v.buffer
}

/** Der Server nach Absprache. `stoer(method, path, n)` darf eine Antwort vorgeben, werfen oder warten. */
const server = { stuecke: [], order: null, geloescht: 0, part_bytes: 100_000, stoer: null, zahl: 0, geladen: [] }
const echt = window.fetch.bind(window), json = (o, status = 200) => new Response(JSON.stringify(o), { status })
window.fetch = async (url, init = {}) => {
  const path = String(url), method = init.method ?? "GET"
  if (path.startsWith("/api/modules/tonstudio/soundfonts/builtin")) return echt("/gm.sf3")
  if (!path.startsWith(P)) return echt(url, init)
  const rest = path.slice(P.length)
  if (rest.startsWith("/file?rel=")) { const q = decodeURIComponent(rest.slice(10)); server.geladen.push(q); return KLAENGE[q] ? new Response(wav(12, KLAENGE[q])) : json({}, 404) }
  const gestoert = await server.stoer?.(method, rest, server.zahl++, init.signal); if (gestoert) return gestoert
  if (rest === "/exports" && method === "POST") { server.order = JSON.parse(init.body); server.stuecke = []; return json({ export_id: "x1", part_bytes: server.part_bytes }) }
  if (method === "PUT") {
    if (init.headers["Content-Type"] !== "application/octet-stream" || init.headers.Authorization !== "Bearer geheim") return json({}, 400)
    const n = Number(rest.split("/").at(-1)); if (n > server.stuecke.length) return json({}, 409)
    server.stuecke[n] = new Uint8Array(await new Response(init.body).arrayBuffer()); return json({})
  }
  if (rest === "/exports/x1/finish") { const { frames, ...o } = server.order; return json({ ...o, export_id: "x1", duration: frames / o.sample_rate, bytes: 1, created_at: "", created_by: "till" }) }
  if (method === "DELETE") { server.geloescht++; return json({}) }
  return json([])
}
/** Zusammengesetzte Stücke wieder als Klang */
function empfangen() {
  const roh = new Uint8Array(server.stuecke.reduce((n, s) => n + s.length, 0)); let at = 0
  for (const s of server.stuecke) { roh.set(s, at); at += s.length }
  const v = new DataView(roh.buffer), n = roh.length / 6, wert = (o) => (v.getUint16(o, true) | (v.getInt8(o + 2) << 16)) / 2 ** 23
  return { roh, sides: [0, 3].map((k) => Float32Array.from({ length: n }, (_, i) => wert(i * 6 + k))) }
}
const clip = (source_rel, more) => ({ id: source_rel, source_rel, t_start: 0, src_start: 0, src_end: 8, gain_db: 0, fade_in: 0, fade_out: 0, ...more })
const tonspur = (q, more, c) => ({ ...audio({ clips: [clip(q, c)], ...more }), id: q })
const NOTEN = Array.from({ length: 32 }, (_, i) => [i * 240, 200, 48 + ((i * 7) % 24), 100])
const LIEDER = {
  ton: () => lied([tonspur("ton.wav")], {}), laut: () => lied([tonspur("laut.wav", { gain_db: 6 })], {}), schlag: () => lied([tonspur("schlag.wav")], {}), musik: () => lied([tonspur("musik.wav")], {}),
  spitz: () => lied([tonspur("spitz.wav", { gain_db: 3 })], {}), still: () => lied([tonspur("still.wav")], {}), leer: () => lied([], {}),
  midi: () => lied([spur("m", "n", { program: 0 })], { n: muster(NOTEN) }), fehlt: () => lied([tonspur("ton.wav"), tonspur("weg.wav")], {}),
  // Mit Limiter im Mischpult: Er greift nicht ein, verzögert aber.
  limiter: () => lied([tonspur("ton.wav")], {}, { master: { gain_db: 0, loudness_lufs: -14, limiter: { on: true, ceiling_db: -1, release_ms: 100 } } }),
  lang: (minuten) => lied([...Array.from({ length: 8 }, (_, i) => spur(`m${i}`, "n", { program: i * 8 }, { gain_db: -6, sends: { reverb: 0.1 }, parts: [{ id: "b", pattern_id: "n", tick_start: 0, length: minuten * 57600, offset: 0, mute: false }] })),
    audio({ clips: Array.from({ length: Math.floor(minuten * 7.5) }, (_, i) => clip("musik.wav", { id: `c${i}`, t_start: i * 8 })) })], { n: muster(NOTEN) }),
  hall: () => lied([tonspur("ton.wav", { sends: { reverb: 0.5 } }, { src_end: 2 })], {}),
}
const WAHL = { name: "Probe", format: "wav", bits: 24, bitrate: 320, sample_rate: RATE, range: "song", loudness: "mixer" }
function stelle(name, ziel, minuten) {
  const song = LIEDER[name](minuten); if (ziel !== undefined) song.master = { ...song.master, loudness_lufs: ziel }
  cancelExport(); Object.assign(server, { stoer: null, zahl: 0, geloescht: 0, geladen: [], stuecke: [], part_bytes: 100_000 })
  useStudio.setState({ projectId: "p", song }); usePlayer.setState({ loop: null }); setOtherMix(null); return song
}
const code = (e) => e?.code ?? e?.name ?? null
async function lauf(wahl) {
  const schritte = [], aus = useExport.subscribe((s) => { if (s.step && s.step !== schritte.at(-1)) schritte.push(s.step) })
  await startExport({ ...WAHL, ...wahl }); aus()
  const { step, error, report, missing, file } = useExport.getState()
  return { schritte, step, fehler: code(error), report, missing: missing.map((m) => m.source), datei: file?.export_id ?? null }
}

window.run = {
  /** Ein ganzer Export, dazu dieselben Messwerte noch einmal aus den angekommenen Bytes */
  async mixdown(name, wahl = {}, ziel) {
    stelle(name, ziel); const o = await lauf(wahl)
    if (o.step === "done") { const { sides } = empfangen(); o.angekommen = await measure(sides, wahl.sample_rate ?? RATE); o.frames = sides[0].length; o.order = server.order }
    o.stuecke = server.stuecke.map((s) => s.length); o.geladen = server.geladen; return o
  },
  /** Angekommenes gegen den Render, Wert für Wert. Loop, Klick und fremder Mix dürfen nicht hineinspielen. */
  async gleich(name, loop) {
    const song = stelle(name); usePlayer.setState({ loop, click: { on: true, gainDb: 0, countInBars: 1 } }); setOtherMix((s) => ({ ...s, master: { ...s.master, gain_db: -40 } }))
    const o = await lauf({ range: loop ? "loop" : "song" }), { sides } = empfangen(), store = new SampleStore(async (q) => wav(12, KLAENGE[q]), decoder(RATE)), from = loop ? loop.from / 960 : 0
    const ohne = { ...song, master: { ...song.master, limiter: undefined } }, b = await renderOffline(ohne, { from, to: from + sides[0].length / RATE, sampleRate: RATE }, loadBank, undefined, store); let fehler = 0, pegel = 0
    for (const k of [0, 1]) b.getChannelData(k).forEach((v, i) => { fehler = Math.max(fehler, Math.abs(v - sides[k][i])); pegel = Math.max(pegel, Math.abs(v)) })
    return { ...o, fehler, pegel, sekunden: sides[0].length / RATE }
  },
  /** Langer Song auf Zielwert, Stücke werden nur gezählt. Zeiten je Schritt in Sekunden */
  async lang(minuten, ziel, wahl) {
    stelle("lang", ziel, minuten); server.part_bytes = 8 * 2 ** 20; let bytes = 0; const zeit = {}; let t = performance.now(), jetzt = null
    server.stoer = (method, path, n, signal) => (method === "PUT" ? json({}) : undefined)
    const senden = window.fetch; window.fetch = (u, i) => { if (i?.method === "PUT") bytes += i.body.length; return senden(u, i) }
    const aus = useExport.subscribe(({ step }) => { if (step === jetzt) return; if (jetzt) zeit[jetzt] = +((performance.now() - t) / 1000).toFixed(1); jetzt = step; t = performance.now() })
    const o = await lauf({ loudness: "target", ...wahl }); aus(); window.fetch = senden
    return { step: o.step, fehler: o.fehler, report: o.report, zeit, bytes, soll: server.order?.frames * 6 }
  },
  /** Abbruch in einem Schritt: sofort leer, der Server räumt auf, danach geht es wieder. */
  async abbruch(schritt) {
    stelle("midi"); server.stoer = async (method, path) => { if (schritt === "upload" && path.endsWith("/parts/2")) { cancelExport(); await wait(50) } }
    const aus = useExport.subscribe((s) => { if (schritt !== "upload" && s.step === schritt) queueMicrotask(cancelExport) }), t = performance.now()
    await startExport(WAHL); aus(); const ms = performance.now() - t; await wait(100)
    const { step, error } = useExport.getState(), geloescht = server.geloescht; stelle("ton")
    return { step, fehler: code(error), geloescht, ms, rahmen: document.querySelectorAll("iframe").length, danach: (await lauf({})).step }
  },
  /** Netzfehler: Jedes zweite Stück scheitert zweimal, danach ist die Datei trotzdem ganz. */
  async netz(immer) {
    stelle("ton"); server.part_bytes = 500_000; const mal = {}
    server.stoer = (method, path) => { if (method === "PUT") { const k = (mal[path] = (mal[path] ?? 0) + 1); if (immer || (path.endsWith("/1") && k <= 2)) throw new TypeError("Netz") } }
    const o = await lauf({}); return { ...o, versuche: Object.values(mal), geloescht: server.geloescht, bytes: empfangen().roh.length, soll: server.order.frames * 6 }
  },
  /** Der Limiter darf den Klang nicht verschieben. */
  async lage() {
    const side = Float32Array.from({ length: RATE * 4 }, (_, i) => schlag(i / RATE)), m = await toTarget([side, side], RATE, -14, 100)
    const erste = (d) => d.findIndex((v) => Math.abs(v) > 0.3 * d.reduce((a, b) => Math.max(a, Math.abs(b)), 0)); return { begrenzt: m.limited, laenge: m.sides[0].length - side.length, werte: Math.abs(erste(m.sides[0]) - erste(side)) }
  },
  /** Viele lange Stereo-Dateien: wie viele passen, und wie lange dauert der Render mit ihnen */
  async speicher(dateien, minuten, limit) {
    const data = wav(minuten * 60, KLAENGE["ton.wav"], 2), store = new SampleStore(async () => data.slice(0), decoder(RATE), limit ?? decodedLimit())
    const s = lied(Array.from({ length: dateien }, (_, i) => tonspur(`d${i}`, { gain_db: -20 }, { src_end: minuten * 60 })), {}); let t = performance.now()
    const fehlt = await store.missing(s), laden = performance.now() - t; await window.vorher?.(); t = performance.now()
    if (fehlt.length === 0) await renderOffline(s, { from: 0, to: minuten * 60, sampleRate: RATE }, loadBank, undefined, store)
    return { grenze: (limit ?? decodedLimit()) / 2 ** 20, geraet: navigator.deviceMemory, fehlt: fehlt.map((m) => code(m.error)), laden: Math.round(laden), render: Math.round(performance.now() - t) }
  },
}
window.bereit = true
