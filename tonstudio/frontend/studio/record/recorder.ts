// Aufnahme im laufenden Song. Solange sie läuft, liegt das Gespielte neben dem Song, beim Stopp wird es ein Schritt im
// Verlauf. Gerechnet wird in core/takes.ts und edit/record.ts.
import { create } from "zustand"
import { retrospective } from "../../core/playBuffer"
import { takeOf, type Take } from "../../core/takes"
import { tempoClock } from "../../core/time"
import { recordTake, type RecordOptions, type RecordResult } from "../../edit/record"
import type { MidiTrack, SlotName, Song } from "../../types"
import { editSong, refuseFrozen, useEditNotice } from "../blockActions"
import { recall, remember } from "../memory"
import { attachWatch, audio, heardAt, play, position, resend, setOpenEnd, setOverlay, usePlayer } from "../player"
import { useStudio } from "../store"
import { LoopRounds } from "./loopRounds"
import type { PlayEvent } from "./playEvents"
import { attachRecorder, forgetPlayed, playedOn, resetPlayed } from "./playIn"
import { clearTimeLog, keepLogFrom, timeLog, traceTime } from "./timeLog"

export const DELAY_MIN = -200
export const DELAY_MAX = 500

interface RecorderState extends RecordOptions {
  /** `waiting`: Die Klänge laden noch, oder es wird vorgezählt */
  state: "off" | "waiting" | "recording"
  trackId: string | null
  /** Ausgleich in Millisekunden: So viel später als gehört kommt Gespieltes an. Die Verzögerung der Ausgabe ist schon abgezogen. */
  delayMs: number
  /** Ergebnis der letzten Aufnahme mit Fassungen: belegte Plätze und wie viele wegfielen, weil keiner frei war */
  takes: { slots: readonly SlotName[]; dropped: number } | null
}
const inRange = (ms: number) => Math.min(DELAY_MAX, Math.max(DELAY_MIN, Math.round(ms) || 0))
export const useRecorder = create<RecorderState>()(() => ({
  state: "off", trackId: null, mode: "overdub", range: undefined, quantize: undefined, delayMs: inRange(Number(recall("record-delay"))), takes: null,
}))
const set = useRecorder.setState

interface Run {
  songId: string
  trackId: string
  /** Uhrzeit, ab der Gespieltes zählt */
  start: number
  events: PlayEvent[]
  options: RecordOptions
  delayMs: number
  rounds: LoopRounds
  /** Es klingt schon etwas davon mit */
  heard: boolean
}
let run: Run | null = null

const midiTrack = (song: Song | null, id: string) => song?.tracks.find((t): t is MidiTrack => t.id === id && t.kind === "midi")

/** Gilt ab der nächsten Aufnahme. */
export function setRecordOptions({ delayMs, ...options }: Partial<RecordOptions & { delayMs: number }>): void {
  set(options)
  if (delayMs === undefined) return
  set({ delayMs: inRange(delayMs) })
  remember("record-delay", `${inRange(delayMs)}`)
}

/** Aus dem Stillstand mit Vorzähler, im Lauf sofort. Muss wie `play` direkt aus einem Klick oder Tastendruck kommen. */
export async function startRecording(trackId: string): Promise<void> {
  const { song } = useStudio.getState()
  const track = midiTrack(song, trackId)
  if (run || !song || !track) return
  if (track.frozen) return refuseFrozen(trackId)
  const { mode, range, quantize, delayMs } = useRecorder.getState()
  // Der Versatz der Spur gehört dazu: Ihre Noten klingen um ihn später, als sie geschrieben stehen.
  const delay = delayMs + track.delay_ms
  const playing = usePlayer.getState().state === "playing"
  const mine: Run = run = {
    songId: song.id, trackId, start: heardAt(), events: [], options: { mode, range, quantize }, delayMs: delay, rounds: new LoopRounds(quantize, delay), heard: false,
  }
  keepLogFrom(mine.start)
  setOpenEnd(true)
  set({ state: playing ? "recording" : "waiting", trackId, takes: null })
  if (usePlayer.getState().state !== "stopped") return
  await play()
  // Beim Laden gescheitert oder abgebrochen: Dann hat sich am Zustand des Spielers nichts geändert.
  if (run === mine && usePlayer.getState().state === "stopped") finish()
}

/** Beendet die Aufnahme, die Wiedergabe läuft weiter. */
export const stopRecording = (): void => finish()

function finish(): void {
  const mine = run
  if (!mine) return
  run = null
  const now = audio()
  if (now) traceTime(now.transport.timeline, now.ctx.currentTime)
  setOverlay(null)
  set({ state: "off", trackId: null })
  const before = useStudio.getState().song
  if (before?.id === mine.songId) write("record", mine.trackId, takeUntil(mine, heardAt()), mine.options)
  if (mine.heard && useStudio.getState().song === before) resend()
  setOpenEnd(false)
  keepLogFrom(Infinity)
}

const takeUntil = ({ events, start, delayMs }: Run, end: number, before = Infinity): Take =>
  takeOf(before === Infinity ? events : events.filter((e) => e.type !== "on" || e.time < before), { spans: timeLog(), start, end, delayMs })

/** `false`: Der Song ist, wie er war. Was gespielt wurde, bleibt dann gemerkt. */
function write(label: "record" | "record_last", trackId: string, take: Take, options: RecordOptions): boolean {
  const { song } = useStudio.getState()
  let result: RecordResult | null = null
  const fn = (s: Song) => (result = recordTake(s, trackId, take, options)).song
  if (label === "record") editSong("record", fn)
  else editSong("record_last", fn)
  const { refused, slots = [], dropped = 0 } = (result ?? {}) as Partial<RecordResult>
  if (refused) refuseFrozen(trackId)
  if (useStudio.getState().song === song) return false
  if (slots.length + dropped > 0) set({ takes: { slots, dropped } })
  forgetPlayed(trackId)
  return true
}

/** Übernimmt, was auf der Spur zuletzt ohne Aufnahme gespielt wurde. */
export function captureLast(trackId: string): void {
  const { song } = useStudio.getState()
  const track = midiTrack(song, trackId)
  if (run || !song || !track) return
  if (track.frozen) return refuseFrozen(trackId)
  const played = playedOn(trackId)
  const none = () => useEditNotice.setState({ error: null, hint: "record_none" })
  if (played.length === 0) return none()
  const { delayMs, quantize } = useRecorder.getState()
  const take = retrospective(played, { spans: timeLog(), end: heardAt(), delayMs: delayMs + track.delay_ms, tick: Math.round(position()), clock: tempoClock(song.tempo_map) })
  if (!take.rounds.some((r) => r.notes.length + r.events.length > 0)) return none()
  write("record_last", trackId, take, { mode: "overdub", quantize })
}

/** Legt fertige Runden für die Wiedergabe über den Song. */
function hearRounds(mine: Run, end: number, before: number): void {
  if (mine.events.length === 0) return
  const take = takeUntil(mine, end, before)
  let last: { song: Song; out: Song } | null = null
  setOverlay((song) => {
    if (song.id !== mine.songId) return song
    if (last?.song !== song) {
      let out = song
      try {
        out = recordTake(song, mine.trackId, take, mine.options).song
      } catch {
        // Passt nicht mehr in die Grenzen: Das sagt der Stopp.
      }
      last = { song, out }
    }
    return last.out
  })
  mine.heard = true
  resend()
}

attachRecorder((trackId, event) => { if (run?.trackId === trackId) run.events.push(event) })

attachWatch({
  planned(line, now) {
    traceTime(line, now)
    const mine = run
    if (!mine || !line || mine.options.mode === "takes") return
    const update = mine.rounds.step(line, now)
    // Nicht mitten im Planen am Transport ändern
    if (update) queueMicrotask(() => { if (run === mine) hearRounds(mine, update.end, update.before) })
  },
  closing() {
    finish()
    clearTimeLog()
    resetPlayed()
  },
})

usePlayer.subscribe((now, before) => {
  if (!run || now.state === before.state) return
  if (now.state === "stopped") finish()
  else if (now.state === "playing") set({ state: "recording" })
})
useStudio.subscribe(({ song }, { song: before }) => {
  // Der Bereich gehört zum Song, die übrigen Einstellungen nicht.
  if (song?.id !== before?.id && useRecorder.getState().range) set({ range: undefined })
  if (song?.id !== before?.id && useRecorder.getState().takes) set({ takes: null })
  if (run && (song?.id !== run.songId || !midiTrack(song, run.trackId))) finish()
})
