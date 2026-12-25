// Aufnahme im laufenden Song. Solange sie läuft, liegt das Gespielte neben dem Song, beim Stopp wird es ein Schritt im
// Verlauf. Gerechnet wird in core/takes.ts und edit/record.ts.
import { retrospective } from "../../core/playBuffer"
import { takeOf, type Take } from "../../core/takes"
import { tempoClock } from "../../core/time"
import { recordTake, type RecordOptions, type RecordResult } from "../../edit/record"
import type { MidiTrack, Song } from "../../types"
import { editSong, refuseFrozen, useEditNotice } from "../blockActions"
import { lockLive, refuseLocked } from "../live"
import { padRecording } from "../padRecorder"
import { attachWatch, audio, dropSuggestion, heardAt, play, position, resend, setOpenEnd, setOverlay, stop, usePlayer } from "../player"
import { attachSettle, useStudio } from "../store"
import { LoopRounds } from "./loopRounds"
import type { PlayEvent } from "./playEvents"
import { attachRecorder, forgetPlayed, playedOn, resetPlayed } from "./playIn"
import { useRecorder } from "./recorderState"
import { clearTimeLog, keepLogFrom, timeLog, traceTime } from "./timeLog"

/** So viel Gespieltes fasst eine Aufnahme. Von Hand kommt niemand dorthin, ein defektes Gerät im Dauerfeuer schon. */
export const MAX_PLAYED = 100_000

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
  /** Die Aufnahme hat die Wiedergabe gestartet */
  started: boolean
}
let run: Run | null = null

/** Aufnahme, die nicht in den Song passte. „Gespieltes übernehmen“ holt sie ganz, der Merkspeicher reicht nur eine Minute. */
interface Kept {
  songId: string
  trackId: string
  take: Take
  options: RecordOptions
  /** Uhrzeit ihres Endes: Danach Gespieltes gehört nicht mehr dazu. */
  end: number
}
let kept: Kept | null = null

const midiTrack = (song: Song | null, id: string) => song?.tracks.find((t): t is MidiTrack => t.id === id && t.kind === "midi")

/** Aus dem Stillstand mit Vorzähler, im Lauf sofort. Muss wie `play` direkt aus einem Klick oder Tastendruck kommen. */
export async function startRecording(trackId: string): Promise<void> {
  const { song } = useStudio.getState()
  const track = midiTrack(song, trackId)
  if (run || !song || !track) return
  if (track.frozen) return refuseFrozen(trackId)
  if (padRecording() || useRecorder.getState().source === "mic") return refuseLocked()
  dropSuggestion()
  const { mode, range, quantize, delayMs } = useRecorder.getState()
  // Der Versatz der Spur gehört dazu: Ihre Noten klingen um ihn später, als sie geschrieben stehen.
  const delay = delayMs + track.delay_ms
  const { state, loading } = usePlayer.getState()
  const playing = state === "playing"
  const mine: Run = run = {
    songId: song.id, trackId, start: heardAt(), events: [], options: { mode, range, quantize }, delayMs: delay, rounds: new LoopRounds(quantize, delay), heard: false,
    started: state === "stopped" && !loading,
  }
  keepLogFrom(mine.start)
  setOpenEnd(true)
  set({ state: playing ? "recording" : "waiting", trackId, takes: null })
  lockLive(trackId)
  if (usePlayer.getState().state !== "stopped") return
  await play()
  // Beim Laden gescheitert oder abgebrochen: Dann hat sich am Zustand des Spielers nichts geändert.
  if (run === mine && usePlayer.getState().state === "stopped") finish()
}

/** Beendet die Aufnahme, die Wiedergabe läuft weiter. Hat noch nichts begonnen, bricht es auch den Start ab. */
export function stopRecording(): void {
  const early = run?.started && useRecorder.getState().state === "waiting"
  finish()
  if (early) stop()
}

function finish(): void {
  const mine = run
  if (!mine) return
  run = null
  const now = audio()
  if (now) traceTime(now.transport.timeline, now.ctx.currentTime)
  setOverlay(null)
  set({ state: "off", trackId: null })
  lockLive(null)
  const before = useStudio.getState().song
  if (before?.id === mine.songId) {
    const { songId, trackId, options } = mine
    const end = heardAt()
    const take = takeUntil(mine, end)
    const done = write("record", trackId, take, options)
    const failed = useEditNotice.getState().error !== null || !midiTrack(before, trackId) || midiTrack(before, trackId)?.frozen
    if (done) kept = null
    else if (failed && hasNotes(take)) kept = { songId, trackId, take, options, end }
  }
  if (mine.heard && useStudio.getState().song === before) resend()
  setOpenEnd(false)
  keepLogFrom(Infinity)
}

const takeUntil = ({ events, start, delayMs }: Run, end: number, before = Infinity): Take =>
  takeOf(before === Infinity ? events : events.filter((e) => e.type !== "on" || e.time < before), { spans: timeLog(), start, end, delayMs })

const hasNotes = (take: Take): boolean => take.rounds.some((r) => r.notes.length + r.events.length > 0)

/** Schließt ab, was gerade aufgenommen wird, ohne die Wiedergabe anzuhalten. */
export const finishRecording = finish

/** `false`: Der Song ist, wie er war. Was gespielt wurde, bleibt dann gemerkt. `until` wie bei `forgetPlayed` */
function write(label: "record" | "record_last", trackId: string, take: Take, options: RecordOptions, until?: number): boolean {
  const { song } = useStudio.getState()
  let result: RecordResult | null = null
  const fn = (s: Song) => (result = recordTake(s, trackId, take, options)).song
  if (label === "record") editSong("record", fn)
  else editSong("record_last", fn)
  const { refused, slots = [], dropped = 0 } = (result ?? {}) as Partial<RecordResult>
  if (refused) refuseFrozen(trackId)
  if (useStudio.getState().song === song) return false
  if (slots.length + dropped > 0) set({ takes: { slots, dropped } })
  forgetPlayed(trackId, until)
  return true
}

/** Übernimmt eine Aufnahme, die nicht in den Song passte, sonst was auf der Spur zuletzt ohne Aufnahme gespielt wurde. */
export function captureLast(trackId: string): void {
  const { song } = useStudio.getState()
  const track = midiTrack(song, trackId)
  if (run || padRecording() || useRecorder.getState().source === "mic" || !song || !track) return
  if (track.frozen) return refuseFrozen(trackId)
  if (kept?.songId === song.id && kept.trackId === trackId) {
    if (write("record_last", trackId, kept.take, kept.options, kept.end)) kept = null
    return
  }
  const played = playedOn(trackId)
  const none = () => useEditNotice.setState({ error: null, hint: "record_none" })
  if (played.length === 0) return none()
  const { delayMs, quantize } = useRecorder.getState()
  const take = retrospective(played, { spans: timeLog(), end: heardAt(), delayMs: delayMs + track.delay_ms, tick: Math.round(position()), clock: tempoClock(song.tempo_map) })
  if (!hasNotes(take)) return none()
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

attachRecorder((trackId, event) => {
  if (run?.trackId !== trackId) return
  run.events.push(event)
  if (run.events.length < MAX_PLAYED) return
  finish()
  if (useEditNotice.getState().error === null) useEditNotice.setState({ error: null, hint: "record_full", trackId: undefined })
})
attachSettle(finish)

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
    if (kept) kept.end = -Infinity          // die nächste Uhr beginnt wieder bei 0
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
  if (song?.id !== before?.id) kept = null
  // Der Bereich gehört zum Song, die übrigen Einstellungen nicht.
  if (song?.id !== before?.id && useRecorder.getState().range) set({ range: undefined })
  if (song?.id !== before?.id && useRecorder.getState().takes) set({ takes: null })
  if (run && (song?.id !== run.songId || !midiTrack(song, run.trackId))) finish()
})
