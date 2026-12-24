// Mitschnitt vom Launchpad: merkt sich, was auf jeder Spur wirklich galt, und legt es am Ende als Blöcke in den Song
// (edit/capture.ts), als einen Schritt im Verlauf. Grundlage ist der Zeitplan aus live.ts, nicht der Moment des Klicks.
// Ein Durchlauf reicht bis zum nächsten Sprung. Was später an derselben Songstelle gespielt wird, ersetzt das Frühere.
import { create } from "zustand"
import { barAt } from "../core/bars"
import { addSpan, captureToSong, hasPads, overwrite, type Capture, type CaptureSpan } from "../edit/capture"
import type { Song } from "../types"
import { editSong } from "./blockActions"
import { attachCapture, refuseLocked, tellCapture, type LiveSpot } from "./live"
import { activeLoop, isPlace, jumped, segmentAt, type LivePlace, type LivePlan, type LiveSegment } from "./livePlan"
import { finishRecording } from "./record/recorder"
import { useRecorder } from "./record/recorderState"
import { attachSettle, useStudio } from "./store"

/** `running`: Es wird mitgeschnitten, oder der Mitschnitt wartet im Stillstand auf die Wiedergabe. */
export const useCapture = create<{
  running: boolean
  /** Ergebnis des letzten Mitschnitts. `none`: Es lief kein Pad. `kept`: Überall, wo eins lief, hat sich der Song geändert. */
  outcome: "taken" | "none" | "kept" | null
}>()(() => ({ running: false, outcome: null }))

interface Pass {
  from: number
  /** Bis hier steht alles in `spans` */
  done: number
  /** Zuletzt gespielte Stelle. Geht es rückwärts, ist der Loop gesprungen. */
  tick: number
  now: LiveSegment
  spans: CaptureSpan[]
  /** Nach einem Loop-Sprung: Solange live.ts seinen Plan `raw` noch nicht umgestellt hat, gilt `plan`. */
  ahead?: { raw: LivePlan; plan: LivePlan }
}

let songId = ""
/** Der Song zu Beginn */
let began: Song | null = null
let capture: Capture = new Map()
let passes = new Map<string, Pass>()
/** Zuletzt gehörter Stand */
let heard: { at: LivePlace; tracks: readonly LiveSpot[] } | null = null

/** Beginnt den Mitschnitt, im Stillstand mit der nächsten Wiedergabe. */
export function startCapture(): void {
  const { song } = useStudio.getState()
  if (!song || useCapture.getState().running) return
  if (useRecorder.getState().source === "mic") return refuseLocked()
  songId = song.id
  began = song
  forget()
  useCapture.setState({ running: true, outcome: null })
  attachCapture({ heard: hear, jumping, finish })
  tellCapture()
}

/** Beendet den Mitschnitt und legt ihn in den Song. Die Wiedergabe läuft weiter, eine Aufnahme endet mit. */
export function stopCapture(): void {
  if (!useCapture.getState().running) return
  tellCapture()
  finishRecording()          // zuerst: Was sie in den Song legt, lässt der Mitschnitt stehen
  finish()()
}

function forget(): void {
  capture = new Map()
  passes = new Map()
  heard = null
}

const spanOf = ({ slot, from }: LiveSegment, start: number, to: number): CaptureSpan => ({ from: start, to, slot, origin: isPlace(slot) ? from : 0 })

/** Schreibt mit, was der Plan bis `to` gespielt hat. */
function follow(pass: Pass, { segments }: LivePlan, to: number): void {
  segments.forEach((segment, i) => {
    const start = Math.max(pass.done, i === 0 ? -Infinity : segment.from)
    const end = Math.min(to, segments[i + 1]?.from ?? Infinity)
    if (end > start) addSpan(pass.spans, spanOf(segment, start, end))
  })
  pass.done = Math.max(pass.done, to)
}

function hear(at: LivePlace, tracks: readonly LiveSpot[]): void {
  if (at.song.id !== songId) return
  const before = heard
  heard = { at, tracks }
  for (const spot of tracks) {
    let { plan } = spot
    let pass = passes.get(spot.id)
    if (pass?.ahead?.raw === plan) plan = pass.ahead.plan
    if (pass && spot.at.tick < pass.tick - 1) {
      const loop = activeLoop(spot.at)
      const to = loop?.to ?? edge(before?.at ?? at)
      if (loop) follow(pass, plan, to)
      capture = new Map(capture).set(spot.id, closed(spot.id, pass, to))
      pass = undefined
      if (loop) {
        plan = jumped(plan, spot.at)
        pass = { from: loop.from, done: loop.from, tick: loop.from, now: plan.segments[0], spans: [], ahead: { raw: spot.plan, plan } }
      }
    }
    if (!pass) {
      const from = edge(nearby(spot.at, at))
      pass = { from, done: from, tick: spot.at.tick, now: plan.segments[0], spans: [] }
    }
    follow(pass, plan, spot.at.tick)
    pass.tick = spot.at.tick
    pass.now = segmentAt(plan, spot.at.tick)
    passes.set(spot.id, pass)
  }
}

/**
 * Spuren mit Zeitversatz richten sich nach der Wiedergabe, damit alle im selben Takt enden. Nur wer am Loop-Sprung noch
 * davor oder schon dahinter steht, zählt für sich.
 */
function nearby(own: LivePlace, main: LivePlace): LivePlace {
  const loop = activeLoop(main)
  return loop && Math.abs(own.tick - main.tick) * 2 > loop.to - loop.from ? own : main
}

/** Der nächstgelegene Taktstrich, `after`: der am Ende des laufenden Takts. Ein Loop wird nicht verlassen. */
function edge(at: LivePlace, after = false): number {
  const { start, next } = barAt(at.song.signature_map, at.tick)
  const bar = after || at.tick - start > next - at.tick ? next : start
  const loop = activeLoop(at)
  return loop && at.tick >= loop.from ? Math.min(loop.to, Math.max(loop.from, bar)) : bar
}

/** Mitschnitt der Spur samt diesem Durchlauf bis `to`. Was gerade spielt, gilt bis dahin, ein wartender Wechsel nicht. */
function closed(id: string, pass: Pass, to: number): readonly CaptureSpan[] {
  const spans = [...pass.spans]
  if (to > pass.done) addSpan(spans, spanOf(pass.now, pass.done, to))
  return overwrite(capture.get(id) ?? [], spans, pass.from, to)
}

function closeAll(after = false): Capture {
  const all = new Map(capture)
  for (const spot of heard?.tracks ?? []) {
    const pass = passes.get(spot.id)
    if (pass) all.set(spot.id, closed(spot.id, pass, edge(nearby(spot.at, heard!.at), after)))
  }
  return all
}

/** Die Wiedergabe springt gleich an eine andere Stelle. */
function jumping(): void {
  capture = closeAll()
  passes = new Map()
  heard = null
}

/** Beendet den Mitschnitt. Der Song ändert sich erst mit dem Aufruf des Ergebnisses. */
function finish(): () => void {
  // Kürzer als ein halber Takt gespielt: Der angefangene Takt zählt dann ganz, sonst bliebe nichts übrig.
  const nearest = closeAll()
  const result = hasPads(nearest) ? nearest : closeAll(true)
  const [id, first] = [songId, began ?? undefined]
  forget()
  attachCapture(null)
  useCapture.setState({ running: false })
  return () => {
    if (useStudio.getState().song?.id !== id) return
    finishRecording()
    const before = useStudio.getState().song
    if (hasPads(result)) editSong("launch_capture", (song) => captureToSong(song, result, first))
    useCapture.setState({ outcome: useStudio.getState().song !== before ? "taken" : hasPads(result) ? "kept" : "none" })
  }
}

// Vor einem anderen Song oder dem Schließen der Seite kommt der Mitschnitt noch in den alten.
attachSettle(stopCapture, true)
useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id === before?.id) return
  if (useCapture.getState().running) finish()
  useCapture.setState({ outcome: null })
})
