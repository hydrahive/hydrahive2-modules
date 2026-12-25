// Aufnahme in einen leeren Launchpad-Platz. Sie beginnt und endet am Taktende, danach läuft der Platz im Takt weiter. Der
// Song ändert sich erst am Ende, als ein Schritt im Verlauf. Kurz vor dem Ende liegt das Pattern schon für die Wiedergabe
// über dem Song: Der Ablaufplaner plant voraus, sonst fehlte der Anfang. Gerechnet wird in edit/padTake.ts.
import { logSpans } from "../core/spanLog"
import { noRoom, padTake, recordToSlot, wholeBars, type PadTake } from "../edit/padTake"
import { LOOKAHEAD_S } from "../engine/scheduler"
import type { Timeline } from "../engine/timeline"
import type { MidiTrack, SlotName, Song } from "../types"
import { editSong, refuseFrozen, useEditNotice } from "./blockActions"
import { launch } from "./launchpad"
import { placeNow, promiseSlot, refuseLocked, switchTracks, trackOf } from "./live"
import { secondsToSwitch, STOP } from "./livePlan"
import { PAD_OFF, usePadRecorder } from "./padRecorder"
import { endTime, startTime } from "./padTiming"
import { attachWatch, audio, dropSuggestion, heardAt, resend, setOpenEnd, setOverlay, stop, usePlayer } from "./player"
import type { PlayEvent } from "./record/playEvents"
import { attachRecorder, forgetPlayed } from "./record/playIn"
import { MAX_PLAYED } from "./record/recorder"
import { useRecorder } from "./record/recorderState"
import { keepLogFrom, timeLog } from "./record/timeLog"
import { attachSettle, useStudio } from "./store"

export { usePadRecorder } from "./padRecorder"

/** So lange vor dem Ende liegt das Pattern bereit: mehr als die Vorausschau des Ablaufplaners */
const READY_S = 0.4

interface Run {
  songId: string
  trackId: string
  slot: SlotName
  events: PlayEvent[]
  /** Uhrzeiten von Anfang und Ende, ohne den Zeitversatz der Spur */
  start: number
  end: number
  /** Die Wiedergabe lief noch nicht: Es beginnt mit ihr. */
  fresh: boolean
  /** Die Aufnahme hat die Wiedergabe gestartet. */
  started: boolean
  line: Timeline | null
  /** Tempo und Loop, für die `start` gerechnet ist */
  basis: unknown[]
  /** Ein neues Tempo oder ein neuer Loop gilt erst hinter dem schon Geplanten. Bis dahin wird `start` nachgerechnet. */
  unsettled: number
  ready: boolean
}
let run: Run | null = null

const midiTrack = (song: Song | null, id: string): MidiTrack | undefined => {
  const track = trackOf(song, id)
  return track?.kind === "midi" ? track : undefined
}
const basisOf = (song: Song) => [song.tempo_map, song.signature_map, usePlayer.getState().loop]
const mark = (state: "waiting" | "recording" | "ending") => { if (run) usePadRecorder.setState({ state, trackId: run.trackId, slot: run.slot }) }

/**
 * Drücken auf einen Platz bei scharfer Aufnahme. Leer: Sie beginnt am nächsten Taktende, aus dem Stillstand mit der Wiedergabe.
 * Noch einmal auf denselben: Sie endet am nächsten Taktende, vor ihrem Beginn fällt sie aus. Direkt aus einem Klick oder
 * Tastendruck aufrufen, sonst sperrt der Browser den Ton. Belegte Plätze ändern nichts.
 */
export function recordPad(trackId: string, slot: SlotName): void {
  if (run?.trackId === trackId && run.slot === slot) return stopPadRecording()
  const { song } = useStudio.getState()
  const track = midiTrack(song, trackId)
  if (!song || !track || track.slots?.[slot] !== undefined) return
  if (track.frozen) return refuseFrozen(trackId)
  if (run || useRecorder.getState().state !== "off") return refuseLocked()
  setOpenEnd(true, "pads")
  dropSuggestion()
  const { state, loading } = usePlayer.getState()
  const playing = state === "playing"
  const now = audio()
  const line = playing && now ? now.transport.timeline : null
  // Gleich nach einem Sprung beginnt die Zeitachse erst in einem Augenblick, bis dahin steht die Stelle.
  const start = line && now ? Math.max(now.ctx.currentTime, line.start) + secondsToSwitch(placeNow(song)) : Infinity
  run = {
    songId: song.id, trackId, slot, events: [], start, end: Infinity, fresh: !playing, started: state === "stopped" && !loading,
    line, basis: basisOf(song), unsettled: 0, ready: false,
  }
  keepLogFrom(heardAt())
  promiseSlot({ trackId, slot })
  mark("waiting")
  launch(song, new Map([[trackId, STOP]]), true)
}

/** Beendet die Aufnahme am nächsten Taktende, danach spielt der Platz. Hat sie noch nicht begonnen, fällt sie aus. */
export function stopPadRecording(): void {
  const { state } = usePadRecorder.getState()
  const { song } = useStudio.getState()
  if (state === "waiting") return cancelPadRecording()
  if (!run || !song || state !== "recording") return
  mark("ending")
  switchTracks(song, new Map([[run.trackId, run.slot]]))
  const now = audio()
  if (now?.transport.timeline) follow(now.transport.timeline, now.ctx.currentTime)
}

/** Verwirft die Aufnahme. Die Wiedergabe läuft weiter, außer sie sollte erst mit der Aufnahme beginnen. */
export function cancelPadRecording(): void {
  const early = run?.started && usePadRecorder.getState().state === "waiting"
  if (!run) return
  leave()
  resend()
  if (early) stop()
}

function leave(): Run | null {
  const mine = run
  run = null
  setOverlay(null)
  promiseSlot(null)
  keepLogFrom(Infinity)
  usePadRecorder.setState(PAD_OFF)
  return mine
}

const delayOf = (track: MidiTrack) => useRecorder.getState().delayMs + track.delay_ms

function takeUntil({ events, start }: Run, track: MidiTrack, end: number, line: Timeline | null): PadTake {
  return padTake(events, { spans: line ? logSpans(timeLog(), line, end) : timeLog(), start, end, delayMs: delayOf(track) }, heardAt())
}

/** Schreibt die Aufnahme in den Song. `false`: Es gab nichts, oder es passt nicht hinein. */
function adopt(take: (mine: Run, track: MidiTrack, song: Song) => PadTake): boolean {
  const { song } = useStudio.getState()
  const mine = run
  const track = mine && midiTrack(song, mine.trackId)
  if (!mine || !song || !track || song.id !== mine.songId) { leave(); return false }
  const { quantize } = useRecorder.getState()
  const result = take(mine, track, song)
  leave()
  editSong("launch_record", (s) => recordToSlot(s, mine.trackId, mine.slot, result, quantize))
  if (useStudio.getState().song === song) {
    // Das Gespielte bleibt gemerkt, „Gespieltes übernehmen“ holt es in den Song.
    if (noRoom(song, mine.trackId, result)) useEditNotice.setState({ error: null, hint: "pads_full", trackId: undefined })
    resend()
    return false
  }
  forgetPlayed(mine.trackId)
  return true
}

/** Sofort zu Ende, auf ganze Takte. `goOn`: Der Platz spielt ab dem nächsten Taktende. */
function finishNow(end: number, goOn = false): void {
  if (!run) return
  if (usePadRecorder.getState().state === "waiting" || end <= run.start) return void (leave(), resend())
  const { trackId, slot } = run
  const done = adopt((mine, track, song) => (mine.end <= end ? takeUntil(mine, track, mine.end, null) : wholeBars(song, takeUntil(mine, track, end, null))))
  const { song } = useStudio.getState()
  if (done && goOn && song && midiTrack(song, trackId)?.slots?.[slot] !== undefined) switchTracks(song, new Map([[trackId, slot]]))
}

/** Legt das Pattern für die Wiedergabe über den Song. Die letzten Töne kommen mit `adopt` dazu. */
function prepare(mine: Run, line: Timeline): void {
  const track = midiTrack(useStudio.getState().song, mine.trackId)
  if (!track) return
  const take = takeUntil(mine, track, mine.end, line)
  const { quantize } = useRecorder.getState()
  let last: { song: Song; out: Song } | null = null
  setOverlay((song) => {
    if (song.id !== mine.songId) return song
    if (last?.song !== song) {
      let out = song
      try {
        out = recordToSlot(song, mine.trackId, mine.slot, take, quantize)
      } catch {
        // Passt nicht in die Grenzen: Das sagt das Ende der Aufnahme.
      }
      last = { song, out }
    }
    return last.out
  })
  resend()
}

/** Nach jedem Planen: Hat etwas begonnen, ist es bald zu Ende, ist es vorbei? Am Transport ändert sich hier noch nichts. */
function follow(line: Timeline, now: number): void {
  const { song } = useStudio.getState()
  const mine = run
  const track = mine && midiTrack(song, mine.trackId)
  if (!mine || !song || !track) return
  const later = (what: () => void) => queueMicrotask(() => { if (run === mine) what() })
  const moved = mine.line !== null && mine.line !== line
  mine.line = line
  const { state } = usePadRecorder.getState()
  if (state === "waiting") {
    // Zuerst: Der Zeitgeber trifft den Anfang nie genau, neu gerechnet läge er dann einen Takt später.
    if (!moved && now >= mine.start) return mark("recording")
    const basis = basisOf(song)
    const stale = moved || basis.some((x, i) => x !== mine.basis[i])
    mine.basis = basis
    if (stale) mine.unsettled = now + 2 * LOOKAHEAD_S
    if (mine.fresh || now < mine.unsettled) mine.start = startTime(song, line, now)
    return
  }
  // Jemand ist im Song gesprungen: Aufgenommen ist, was davor lag.
  if (moved) return later(() => finishNow(line.start, true))
  if (state !== "ending" || usePlayer.getState().state !== "playing") return
  const own = track.delay_ms / 1000
  if (now < mine.end + own) mine.end = endTime(mine.slot, song, track, now)
  if (!mine.ready && now >= mine.end + own - READY_S) {
    mine.ready = true
    later(() => prepare(mine, line))
  }
  // Was bis zum Ende gespielt wurde, kommt um die Verzögerung später an.
  if (now >= mine.end + own && heardAt() >= mine.end + delayOf(track) / 1000) later(() => adopt((m, t) => takeUntil(m, t, m.end, line)))
}

attachRecorder((trackId, event) => {
  if (run?.trackId !== trackId) return
  run.events.push(event)
  if (run.events.length < MAX_PLAYED) return
  finishNow(heardAt(), true)
  if (useEditNotice.getState().error === null) useEditNotice.setState({ error: null, hint: "record_full", trackId: undefined })
})
const finishHere = () => { if (run) finishNow(audio()?.ctx.currentTime ?? 0) }
attachSettle(finishHere)
// `null`: Gleich steht die Wiedergabe. Das Pattern muss vor dem Mitschnitt im Song sein, der danach übernommen wird.
attachWatch({ planned: (line, now) => (line ? follow(line, now) : finishNow(now)), closing: finishHere })

usePlayer.subscribe((now, before) => {
  // Beim Laden gescheitert oder abgebrochen: Dann hat sich `state` nie geändert.
  if (run && now.state === "stopped" && (before.state !== "stopped" || (before.loading && !now.loading))) { leave(); resend() }
})
useStudio.subscribe(({ song }) => {
  if (!run) return
  const track = midiTrack(song, run.trackId)
  if (song?.id !== run.songId || !track || track.frozen) { leave(); resend() }
})
