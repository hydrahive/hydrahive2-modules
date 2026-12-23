// Prüfseite für test_record_browser.py: Ein nachgebildeter Spieler tippt genau dann, wenn er den Schlag hört. Steht die
// Note danach auf dem Schlag? Spieler, Transport, Motor und Uhr sind die echten.
import { attachRecorder, playIn } from "/frontend/studio/record/playIn"
import { startRecording, stopRecording } from "/frontend/studio/record/recorder"
import { setRecordOptions, useRecorder } from "/frontend/studio/record/recorderState"
import { audio, heardAt, level, setLoop, stop, usePlayer } from "/frontend/studio/player"
import { useStudio } from "/frontend/studio/store"

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const BAR = 1920
const lied = (tempo_map) => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map, signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [], patterns: {},
  tracks: [{ id: "t", kind: "midi", name: "T", role: "", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [],
    transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program: 16, drums: false, drum_map: "gm" }, parts: [] }],
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "" })

/**
 * `schlaege`: Sekunden ab Songanfang, zu denen getippt wird. `spaet`: so viele ms nach dem Hören. Zugestellt wird bis zu
 * 20 ms später, wie bei einer beschäftigten Seite: Es zählt der Zeitstempel.
 */
async function tippen({ tempo, loop = null, schlaege, options = {}, spaet = 0 }) {
  useStudio.setState({ projectId: "p", song: lied(tempo), status: "saved", past: [] })
  setLoop(loop)
  setRecordOptions({ mode: "overdub", delayMs: 0, ...options })
  await startRecording("t")
  const { ctx, transport } = audio(), start = transport.timeline.start
  // Wann ist eine Stelle des Kontexts am Ausgang? Gerade durch alle Messpunkte, unabhängig von der Umrechnung im Studio.
  const punkte = []
  const messen = () => { const { contextTime, performanceTime } = ctx.getOutputTimestamp(); if (contextTime > 0) punkte.push(performanceTime / 1000 - contextTime) }
  const versatz = () => [...punkte].sort((a, b) => a - b)[punkte.length >> 1]
  while (ctx.currentTime < start) { messen(); await wait(10) }
  let i = 0, laut = 0
  for (const s of schlaege) {
    const gehoert = (start + s + versatz()) * 1000 + spaet
    while (performance.now() < gehoert + ((i * 7) % 20)) { messen(); await wait(2) }
    const pitch = 60 + (i++ % 12)
    playIn("t", { type: "on", pitch, velocity: 100, time: heardAt(gehoert) })
    await wait(60)
    laut = Math.max(laut, level("t"))
    playIn("t", { type: "off", pitch, time: heardAt(gehoert + 60) })
  }
  await wait(150)
  const dabei = useRecorder.getState().state, vorher = useStudio.getState().past.length
  stopRecording(); stop()
  const { song, past } = useStudio.getState(), [track] = song.tracks
  const noten = track.parts.flatMap((p) => song.patterns[p.pattern_id].notes.map((n) => [n[0] + p.tick_start, n[1], n[2]])).sort((a, b) => a[0] - b[0] || a[2] - b[2])
  return { noten, dabei, schritte: [vorher, ...past.map((x) => x.label)], laut, latenz: Math.round((ctx.currentTime - heardAt()) * 1000), fehler: usePlayer.getState().error && String(usePlayer.getState().error) }
}
window.run = { tippen }
window.bereit = Boolean(attachRecorder)
