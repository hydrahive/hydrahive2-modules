// Live-Umschalten: Während der Song läuft, spielt eine Spur ab dem nächsten Taktende einen Pattern-Platz statt ihrer
// Blöcke, oder sie schweigt. Lebt nur in der Wiedergabe: Der Song in `useStudio`, sein Verlauf und das Speichern merken
// davon nichts. Die Befehle des Launchpads stehen in launchpad.ts.
import { create } from "zustand"
import { workerTicker, type Ticker } from "../engine/ticker"
import type { Loop } from "../engine/timeline"
import type { SlotName, Song, Track } from "../types"
import {
  activeLoop, choose, goalOf, heardTick, isOver, isPlace, jumped, loopChanged, nextOf, nowOf, planAt, prepareJump, START, STOP, upcoming,
  type LivePlace, type LivePlan, type LiveSlot,
} from "./livePlan"
import { liveSong, type LiveCache } from "./liveSong"
import { pruned, windowAt, windowFits } from "./liveWindow"
import { useEditNotice } from "./blockActions"
import { attachLive, dropSuggestion, playedPosition, position, resend, setOpenEnd, usePlayer } from "./player"
import { useStudio } from "./store"

export interface LiveTrack {
  /** Was klingt, `null`: der Song, „stop“: nichts */
  now: LiveSlot
  /** Was am Taktende kommt, `undefined`: nichts wartet */
  next: LiveSlot | undefined
}
/** Spuren ohne Live stehen nicht darin. */
export const useLive = create<{ tracks: Record<string, LiveTrack> }>()(() => ({ tracks: {} }))
/** `playing`: Das Launchpad spielt, die Wiedergabe endet nicht von selbst. `onlyPads`: Spuren ohne gestarteten Pad schweigen. */
export const useLaunchpad = create<{ playing: boolean; onlyPads: boolean }>()(() => ({ playing: false, onlyPads: true }))

let songId: string | undefined
let plans = new Map<string, LivePlan>()
/** Zuletzt gespielte Stelle je Spur. Geht es rückwärts, ist der Loop gesprungen. */
const last = new Map<string, number>()
const cache: LiveCache = new Map()
/** Audiospuren ohne Plätze und eingefrorene, die gerade schweigen */
let muted = new Set<string>()
/** Ausgeschriebener Teil, solange das Launchpad spielt */
let window: Loop | null = null
/** Spuren, die nur wegen „Nur Pads“ schweigen, und solche, die trotzdem den Song spielen sollen */
const hushed = new Set<string>()
const freed = new Set<string>()
/** Läuft auch in einem Hintergrund-Reiter ungebremst, sonst käme der Loop-Sprung zu früh. */
let ticker: Ticker | null = null
let ticking = false

export const trackOf = (song: Song | null, id: string): Track | undefined => song?.tracks.find((t) => t.id === id)
/** Auf diesem Platz liegt etwas, das spielen kann. */
export const hasPlace = (track: Track, slot: SlotName): boolean => track.slots?.[slot] !== undefined && !(track.kind === "midi" && track.frozen)
const sounding = () => usePlayer.getState().state === "playing"
export const placeNow = (song: Song, on = sounding()): LivePlace => (on ? { song, tick: playedPosition(), loop: usePlayer.getState().loop } : { song, tick: position(), loop: null })
export const place = (song: Song, track: Track, on = sounding()): LivePlace => {
  const at = placeNow(song, on)
  return on && track.kind === "midi" ? { ...at, tick: heardTick(at, track.delay_ms) } : at
}

/** Was eine MIDI-Spur spielt und wo sie gerade steht */
export interface LiveSpot {
  id: string
  plan: LivePlan
  at: LivePlace
}
/** Mitschnitt (launchCapture.ts): erfährt jeden Stand, bevor sich ein Plan ändert oder verschwindet. */
export interface CaptureHook {
  heard(at: LivePlace, tracks: readonly LiveSpot[]): void
  /** Die Wiedergabe springt gleich, aber nicht wegen des Loops. */
  jumping(): void
  /** Die Wiedergabe steht. Das Ergebnis läuft, sobald Live aufgeräumt ist und alles, was gerade aufnahm, im Song steht. */
  finish(): () => void
}
let capture: CaptureHook | null = null
/** Die Pläne gelten schon für das Ziel eines Sprungs, der Transport steht noch an der alten Stelle. */
let moving = false
export function attachCapture(hook: CaptureHook | null): void {
  capture = hook
  show()
}
export function tellCapture(on = sounding()): void {
  const { song } = useStudio.getState()
  if (!capture || !song || !on || moving) return
  capture.heard(placeNow(song, on), song.tracks.flatMap((t) => (t.kind === "midi" && !t.frozen ? [{ id: t.id, plan: plans.get(t.id) ?? START, at: place(song, t, on) }] : [])))
}

let locked: string | null = null
/** Platz, in den gerade aufgenommen wird: Sein Pattern gibt es noch nicht, und die Spur lässt sich nicht umschalten. */
let promised: { trackId: string; slot: SlotName } | null = null
export const promiseSlot = (next: typeof promised): void => { promised = next }
export const planOf = (trackId: string): LivePlan | undefined => plans.get(trackId)
export const isLocked = (trackId: string): boolean => trackId === locked || trackId === promised?.trackId
/** Auf der Spur, die aufnimmt, spielt der Song: Live spielte statt ihrer Blöcke, und die Aufnahme wäre nicht zu hören. */
export function lockLive(trackId: string | null): void {
  const before = locked
  locked = trackId
  if (trackId !== null) return switchTo(trackId, null)
  const { song } = useStudio.getState()
  if (before === null || !song || !freed.delete(before) || !trackOf(song, before)) return
  const wishes = quietOnes(song)
  switchTracks(song, wishes)
  hush(wishes.keys())
}

/** Wählt einen Platz oder mit `null` wieder den Song. Leere Plätze und eingefrorene Spuren ändern nichts. */
export function switchTo(trackId: string, slot: SlotName | null): void {
  const { song } = useStudio.getState()
  const track = trackOf(song, trackId)
  if (!song || track?.kind !== "midi" || track.frozen || (slot !== null && track.slots?.[slot] === undefined)) return
  if (trackId === promised?.trackId || (slot !== null && trackId === locked)) return refuseLocked()
  tidy(song)
  if (window && slot === null) freed.add(trackId)
  if (!plans.has(trackId) && slot === null) return
  switchTracks(song, new Map([[trackId, slot]]))
}
export const refuseLocked = (): void => useEditNotice.setState({ error: null, hint: "live_record", trackId: undefined })

/** Schaltet mehrere Spuren im selben Takt um und gibt dem Transport einmal den neuen Stand. Prüft nichts mehr. */
export function switchTracks(song: Song, wishes: ReadonlyMap<string, LiveSlot>): void {
  dropSuggestion()
  tellCapture()
  const all = [...wishes].flatMap(([id, slot]) => { const track = trackOf(song, id); return track ? [{ id, slot, at: place(song, track) }] : [] })
  // Spuren mit Zeitversatz stehen an verschiedenen Stellen. Es gilt das Taktende, das die vorderste noch schafft.
  const front = all.reduce<LivePlace | null>((most, { at }) => (most && most.tick >= at.tick ? most : at), null)
  for (const { id, slot, at } of all) {
    hushed.delete(id)
    if (slot !== null) freed.delete(id)
    if (sounding()) put(id, choose(plans.get(id), slot, activeLoop(at) ? at : front!), at.tick)
    else if (slot === null) plans.delete(id)
    else plans.set(id, planAt(at, slot))
  }
  resend()
  show()
}

/** Spuren ohne Pad, die wegen „Nur Pads“ schweigen müssen */
export function quietOnes(song: Song, except?: ReadonlyMap<string, LiveSlot>): Map<string, LiveSlot> {
  const all = window && useLaunchpad.getState().onlyPads ? song.tracks : []
  return new Map(all.filter(({ id }) => id !== locked && !except?.has(id) && !freed.has(id) && goalOf(plans.get(id) ?? planAt({ song, tick: 0, loop: null }, null)) === null).map(({ id }) => [id, STOP]))
}
export const hush = (ids: Iterable<string>): void => { for (const id of ids) hushed.add(id) }

/** Ab jetzt spielt das Launchpad: endlos, bis die Wiedergabe stoppt. */
export function beginPads(song: Song): void {
  tidy(song)
  if (window) return
  window = windowAt(placeNow(song))
  setOpenEnd(true, "pads")
  useLaunchpad.setState({ playing: true })
}

/** „Nur Pads“ an oder aus, im Lauf ab dem nächsten Taktende */
export function setOnlyPads(onlyPads: boolean): void {
  if (useLaunchpad.getState().onlyPads === onlyPads) return
  useLaunchpad.setState({ onlyPads })
  const { song } = useStudio.getState()
  if (!window || !song) return
  if (onlyPads) for (const id of [...freed]) if (id !== locked) freed.delete(id)
  const wishes = onlyPads ? quietOnes(song) : new Map([...hushed].map((id): [string, LiveSlot] => [id, null]))
  switchTracks(song, wishes)
  if (onlyPads) hush(wishes.keys())
}

/** Beendet alles, was live spielt. */
function clearLive(): void {
  plans = new Map()
  for (const all of [last, muted, hushed, freed]) all.clear()
  if (!window) return
  window = null
  setOpenEnd(false, "pads")
  useLaunchpad.setState({ playing: false })
}

/** Merkt sich den Plan. Ist die Spur wieder ganz beim Song, fällt er weg. */
function put(id: string, plan: LivePlan, tick: number): void {
  if (isOver(plan, tick) && plan.cut === undefined) plans.delete(id)
  else plans.set(id, plan)
}

/** Anderer Song, gelöschte oder eingefrorene Spur, geleerter Platz: Live ist dort vorbei, beim Launchpad schweigt die Spur. */
function tidy(song: Song | null): void {
  tellCapture()
  if (song?.id !== songId) clearLive()
  songId = song?.id
  for (const [id, plan] of plans) {
    const track = trackOf(song, id)
    if (!song || !track) { plans.delete(id); continue }
    const at = place(song, track)
    if (!upcoming(plan, at.tick).some((s) => isPlace(s) && !(promised?.trackId === id && promised.slot === s) && !hasPlace(track, s))) continue
    if (window) plans.set(id, planAt(at, STOP))
    else plans.delete(id)
  }
}

const mutedNow = (song: Song) => new Set([...plans].flatMap(([id, plan]) => {
  const track = trackOf(song, id)
  return track && (track.kind === "audio" ? !track.slots : track.frozen) && nowOf(plan, place(song, track).tick) === STOP ? [id] : []
}))

/** Schreibt weiter, bevor der ausgeschriebene Teil zu Ende geht. */
function renew(at: LivePlace): void {
  window = windowAt(at)
  for (const [id, plan] of plans) plans.set(id, pruned(plan, window.from))
}

/** Ein Schritt im Lauf: erkennt Loop-Sprünge, bereitet den nächsten vor und meldet, was klingt. */
function step(): void {
  const { song } = useStudio.getState()
  if (!song || !sounding()) return
  moving = false
  tellCapture()
  let changed = false
  for (const [id, plan] of plans) {
    const at = place(song, trackOf(song, id)!)
    const back = at.tick < (last.get(id) ?? 0) - 1
    last.set(id, at.tick)
    const next = prepareJump(back ? jumped(plan, at) : plan, at)
    put(id, next, at.tick)
    if (plans.get(id) !== plan) changed = true
  }
  if (window && !windowFits(window, placeNow(song))) {
    renew(placeNow(song))
    changed = true
  }
  const quiet = mutedNow(song)
  if (changed || quiet.size !== muted.size || [...quiet].some((id) => !muted.has(id))) resend()
  show()
}

/** Gleicht Anzeige und Zeitgeber ab. */
function show(): void {
  const { song } = useStudio.getState()
  const tracks: Record<string, LiveTrack> = {}
  for (const [id, plan] of plans) {
    const track = trackOf(song, id)
    if (!song || !track) continue
    const { tick } = place(song, track)
    tracks[id] = { now: nowOf(plan, tick), next: nextOf(plan, tick) }
  }
  const old = useLive.getState().tracks
  const ids = Object.keys(tracks)
  if (ids.length !== Object.keys(old).length || ids.some((id) => old[id]?.now !== tracks[id].now || old[id]?.next !== tracks[id].next)) useLive.setState({ tracks })

  const wanted = (plans.size > 0 || capture !== null) && sounding()
  if (wanted === ticking) return
  ticking = wanted
  last.clear()
  if (wanted) (ticker ??= workerTicker()).start(step)
  else ticker?.stop()
}

attachLive({
  song(song) {
    tidy(song)
    if (!song) return song
    // Neue Spuren im Lauf
    for (const id of quietOnes(song).keys()) if (!plans.has(id)) { plans.set(id, planAt(place(song, trackOf(song, id)!), STOP)); hushed.add(id) }
    show()
    muted = mutedNow(song)
    return liveSong(song, plans, usePlayer.getState().loop, cache, { window, muted })
  },
  moved(tick) {
    const { song } = useStudio.getState()
    tellCapture()
    capture?.jumping()
    moving = sounding()
    last.clear()
    if (!song || plans.size === 0) return false
    const at = { song, tick, loop: usePlayer.getState().loop }
    if (window) window = windowAt(at)
    for (const [id, plan] of plans) {
      const slot = goalOf(plan)
      if (slot === null) plans.delete(id)
      else plans.set(id, planAt(at, slot))
    }
    return true
  },
})

usePlayer.subscribe((now, before) => {
  const { song } = useStudio.getState()
  const stopped = now.state === "stopped" && before.state !== "stopped"
  if (stopped) tellCapture(before.state === "playing")
  const takeOver = stopped ? capture?.finish() : undefined
  if (stopped) moving = false
  // Scheitert der Start oder stoppt jemand beim Laden, hat sich `state` nie geändert.
  const failed = window !== null && now.state === "stopped" && before.loading && !now.loading
  if (failed || (stopped && (plans.size > 0 || window))) {
    clearLive()
    resend()
  } else if (now.loop !== before.loop && song && plans.size > 0) {
    tellCapture()
    if (sounding()) for (const [id, plan] of plans) plans.set(id, loopChanged(plan, place(song, trackOf(song, id)!)))
    if (window) renew(placeNow(song))
    resend()
  } else if (now.state !== before.state) show()
  takeOver?.()
})
