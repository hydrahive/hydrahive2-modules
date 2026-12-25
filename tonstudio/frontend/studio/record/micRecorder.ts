// Aufnahme vom Mikrofon auf eine Audiospur. Zustände, Ein- und Ausstieg und Ausgleich wie beim Einspielen (recorder.ts), nur
// liegt das Gespielte auf einem Band. Welche Songstelle wann klang, sagt timeLog.ts, geschnitten und hochgeladen wird danach.
import { tempoClock } from "../../core/time"
import { MicError } from "../../engine/micErrors"
import { connectMicrophone, type MicInput, type Recording } from "../../engine/micInput"
import { openMicrophone, type Microphone } from "../../engine/microphone"
import { takeDelay } from "../../engine/takeAudio"
import type { AudioTrack, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { useCapture } from "../launchCapture"
import { lockLive, refuseLocked } from "../live"
import { padRecording } from "../padRecorder"
import { attachWatch, audio, heardAt, loadAudio, play, setOpenEnd, stop, usePlayer } from "../player"
import { attachSettle, useStudio } from "../store"
import { useMic } from "./micState"
import { keepTake, tapeRoom } from "./micUploads"
import { useRecorder } from "./recorderState"
import { keepLogFrom, timeLog, traceTime } from "./timeLog"

/** Weniger Platz lohnt keine Aufnahme mehr: rund eine Minute in Mono */
const LEAST_BYTES = 10_000_000
/** Mehr nimmt der Server nicht an. */
const MAX_RATE = 96_000
/** So lange bleibt das Mikrofon beim Testen höchstens offen */
const TEST_MS = 60_000

const set = useRecorder.setState

interface Run {
  projectId: string
  song: Song
  trackId: string
  /** Bricht das Öffnen ab */
  abort: AbortController
  input: MicInput | null
  recording: Recording | null
  /** Uhrzeit, ab der die Aufnahme zählt */
  start: number
  /** Die Aufnahme hat die Wiedergabe gestartet */
  started: boolean
}
let run: Run | null = null

export const audioTrack = (song: Song | null, id: string | null): AudioTrack | undefined =>
  song?.tracks.find((t): t is AudioTrack => t.id === id && t.kind === "audio")

/** Öffnet das Mikrofon am Motor der Wiedergabe. Direkt aus einem Klick oder Tastendruck aufrufen. `null`: Der Motor ging nicht an. */
async function openInput(signal: AbortSignal): Promise<MicInput | null> {
  const opening = openMicrophone(useMic.getState().settings, signal)
  const loading = loadAudio()          // auch das zählt noch zum Klick
  let mic: Microphone | null = null
  // Wer beim Laden der Klänge abbricht, soll nicht warten, bis das Mikrofon zugeht.
  const drop = () => mic?.close()
  signal.addEventListener("abort", drop)
  try {
    mic = await opening
    const sound = await loading
    if (signal.aborted || !sound || audio()?.ctx !== sound.ctx) { mic.close(); return null }
    if (sound.ctx.sampleRate > MAX_RATE) {
      useEditNotice.setState({ error: null, hint: "mic_rate", trackId: undefined })
      mic.close()
      return null
    }
    const input = await connectMicrophone(sound.ctx, mic)
    if (!signal.aborted) return input
    void shut(input)
    return null
  } catch (error) {
    mic?.close()
    if (!signal.aborted) useMic.setState({ error })
    return null
  } finally {
    signal.removeEventListener("abort", drop)          // Danach schließt `shut`, und erst wenn der letzte Klang auf dem Band ist.
  }
}

async function shut(input: MicInput): Promise<void> {
  await input.close()
  input.mic.close()
}

/** Aus dem Stillstand mit Vorzähler, im Lauf ab dem Augenblick, in dem das Mikrofon offen ist. */
export async function startMicRecording(trackId: string): Promise<void> {
  const { song, projectId } = useStudio.getState()
  const track = audioTrack(song, trackId)
  if (!song || !track) return
  if (run || useRecorder.getState().state !== "off" || padRecording() || useCapture.getState().running) return refuseLocked()
  stopMicTest()
  const room = tapeRoom()
  if (room < LEAST_BYTES) return useEditNotice.setState({ error: null, hint: "mic_full", trackId: undefined })
  const mine: Run = run = { projectId, song, trackId, abort: new AbortController(), input: null, recording: null, start: 0, started: false }
  // Vor dem Zustand: Der beendet das Anhören eines Vorschlags, und der kann hinter dem Songende stehen.
  setOpenEnd(true)
  set({ state: "waiting", source: "mic", trackId, takes: null })
  useMic.setState({ error: null, result: null })
  lockLive(trackId)
  const input = await openInput(mine.abort.signal)
  if (run !== mine) { if (input) void shut(input); return }
  if (!input) return finish()
  mine.input = input
  input.setMonitor(useMic.getState().monitor)
  mine.recording = input.record(room)
  mine.start = heardAt()
  keepLogFrom(mine.start)
  void mine.recording.done.then((error) => { if (run === mine) finish(error) })
  const { state, loading } = usePlayer.getState()
  if (state === "playing") return set({ state: "recording" })
  if (state !== "stopped") return
  mine.started = !loading
  await play()
  if (run === mine && usePlayer.getState().state === "stopped") finish()
}

/** Beendet die Aufnahme, die Wiedergabe läuft weiter. Hat noch nichts begonnen, bricht es auch den Start ab. */
export function stopMicRecording(): void {
  const early = run?.started && useRecorder.getState().state === "waiting"
  finish()
  if (early) stop()
}

/** `closing`: Der AudioContext geht gleich zu, dann zählt, was schon auf dem Band ist. */
function finish(ended: MicError | null = null, closing = false): void {
  const mine = run
  if (!mine) return
  run = null
  mine.abort.abort()
  const now = audio()
  if (now) traceTime(now.transport.timeline, now.ctx.currentTime)
  const begun = useRecorder.getState().state === "recording", end = heardAt(), spans = timeLog()
  set({ state: "off", source: "midi", trackId: null })
  lockLive(null)
  const { input, recording, song, projectId, trackId, start } = mine
  setOpenEnd(false)
  if (!input || !recording) return
  keepLogFrom(Infinity)
  input.setMonitor(false)
  if (!begun) {
    if (ended) useMic.setState({ error: ended })
    return void shut(input)
  }
  const { range, delayMs } = useRecorder.getState()
  const ctx = now?.ctx, delay = takeDelay({ base: ctx?.baseLatency, output: ctx?.outputLatency, input: input.mic.latency, adjustMs: delayMs })
  // Was zuletzt zu hören war, kommt erst nach dem Weg durch Lautsprecher und Mikrofon an.
  const taped = closing ? shut(input).then(() => ended) : recording.finish(end + delay).then(async (error) => { await shut(input); return error ?? ended })
  const open = useStudio.getState().song
  const latest = open?.id === song.id ? open : song, clock = tempoClock(latest.tempo_map)
  const { loop } = usePlayer.getState()
  keepTake({
    projectId, songId: song.id, trackId, trackName: audioTrack(latest, trackId)?.name ?? audioTrack(song, trackId)!.name, tape: recording.tape, ready: taped,
    ...(loop && { loopStart: clock.toSeconds(Math.max(loop.from, range?.from ?? 0)) }),
    time: { spans, start, end, clock, range, loopFrom: loop?.from, delay },
  })
}

let test: { abort: AbortController; input: MicInput | null; timer?: ReturnType<typeof setTimeout> } | null = null

/** Öffnet das Mikrofon nur für die Pegelanzeige. Geht nach einer Minute von selbst wieder zu. */
export async function startMicTest(): Promise<void> {
  stopMicTest()
  if (run) return
  const mine: NonNullable<typeof test> = test = { abort: new AbortController(), input: null }
  useMic.setState({ testing: true, error: null })
  const input = await openInput(mine.abort.signal)
  if (test !== mine) { if (input) void shut(input); return }
  if (!input) return stopMicTest()
  mine.input = input
  input.setMonitor(useMic.getState().monitor)
  input.mic.onClose((error) => { if (error && test === mine) { stopMicTest(); useMic.setState({ error }) } })
  mine.timer = setTimeout(stopMicTest, TEST_MS)
}

export function stopMicTest(): void {
  const mine = test
  if (!mine) return
  test = null
  clearTimeout(mine.timer)
  mine.abort.abort()
  if (mine.input) void shut(mine.input)
  useMic.setState({ testing: false })
}

export function setMonitor(monitor: boolean): void {
  useMic.setState({ monitor })
  for (const input of [run?.input, test?.input]) input?.setMonitor(monitor)
}

/** Spitzenpegel des offenen Mikrofons */
export const micLevel = (): number => (run?.input ?? test?.input)?.level() ?? 0

attachSettle(() => finish())
attachWatch({ planned: () => undefined, closing() { stopMicTest(); finish(null, true) } })
usePlayer.subscribe((now, before) => {
  if (!run || now.state === before.state) return
  // Auch während der Browser noch nach der Erlaubnis fragt: Sonst liefe der Song danach von selbst wieder los.
  if (now.state === "stopped") finish()
  else if (run.recording && now.state === "playing") set({ state: "recording" })
})
useStudio.subscribe(({ song }) => {
  if (run && (song?.id !== run.song.id || !audioTrack(song, run.trackId))) finish()
})
