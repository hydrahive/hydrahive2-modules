// Live-Umschalten: Während der Song läuft, spielt eine Spur ab dem nächsten Taktende einen Pattern-Platz statt ihrer
// Blöcke. Lebt nur in der Wiedergabe: Der Song in `useStudio`, sein Verlauf und das Speichern merken davon nichts.
import { create } from "zustand"
import { workerTicker, type Ticker } from "../engine/ticker"
import type { MidiTrack, SlotName, Song } from "../types"
import { choose, goalOf, heardTick, isOver, jumped, loopChanged, nextOf, nowOf, planAt, prepareJump, type LivePlace, type LivePlan } from "./livePlan"
import { liveSong, type LiveCache } from "./liveSong"
import { useEditNotice } from "./blockActions"
import { attachLive, playedPosition, position, resend, usePlayer } from "./player"
import { useStudio } from "./store"

export interface LiveTrack {
  /** Was klingt, `null`: der Song */
  now: SlotName | null
  /** Was am Taktende kommt, `undefined`: nichts wartet */
  next: SlotName | null | undefined
}
/** Spuren ohne Live stehen nicht darin. */
export const useLive = create<{ tracks: Record<string, LiveTrack> }>()(() => ({ tracks: {} }))

let songId: string | undefined
let plans = new Map<string, LivePlan>()
/** Zuletzt gespielte Stelle je Spur. Geht es rückwärts, ist der Loop gesprungen. */
const last = new Map<string, number>()
const cache: LiveCache = new Map()
/** Läuft auch in einem Hintergrund-Reiter ungebremst, sonst käme der Loop-Sprung zu früh. */
let ticker: Ticker | null = null
let ticking = false

const midiTrack = (song: Song | null, id: string) => song?.tracks.find((t): t is MidiTrack => t.id === id && t.kind === "midi")
const sounding = () => usePlayer.getState().state === "playing"
const place = (song: Song, track: MidiTrack): LivePlace => {
  const at = { song, tick: playedPosition(), loop: usePlayer.getState().loop }
  return { ...at, tick: heardTick(at, track.delay_ms) }
}

let locked: string | null = null
/** Auf der Spur, die aufnimmt, spielt der Song: Live spielte statt ihrer Blöcke, und die Aufnahme wäre nicht zu hören. */
export function lockLive(trackId: string | null): void {
  locked = trackId
  if (trackId !== null) switchTo(trackId, null)
}

/** Wählt einen Platz oder mit `null` wieder den Song. Leere Plätze und eingefrorene Spuren ändern nichts. */
export function switchTo(trackId: string, slot: SlotName | null): void {
  const { song } = useStudio.getState()
  const track = midiTrack(song, trackId)
  if (!song || !track || track.frozen || (slot !== null && track.slots?.[slot] === undefined)) return
  if (slot !== null && trackId === locked) return useEditNotice.setState({ error: null, hint: "live_record", trackId: undefined })
  tidy(song)
  const old = plans.get(trackId)
  if (!old && slot === null) return
  if (sounding()) put(trackId, choose(old, slot, place(song, track)), place(song, track).tick)
  else if (slot === null) plans.delete(trackId)
  else plans.set(trackId, planAt({ song, tick: position(), loop: null }, slot))
  resend()
  show()
}

/** Merkt sich den Plan. Ist die Spur wieder ganz beim Song, fällt er weg. */
function put(id: string, plan: LivePlan, tick: number): void {
  if (isOver(plan, tick) && plan.cut === undefined) plans.delete(id)
  else plans.set(id, plan)
}

function clear(): void {
  plans = new Map()
  last.clear()
}

/** Anderer Song, gelöschte oder eingefrorene Spur, geleerter Platz: Live ist dort vorbei. */
function tidy(song: Song | null): void {
  if (song?.id !== songId) clear()
  songId = song?.id
  for (const [id, plan] of plans) {
    const track = midiTrack(song, id)
    const wanted = [...plan.segments.map((s) => s.slot), plan.jump, plan.wish]
    if (!track || track.frozen || wanted.some((s) => s && track.slots?.[s] === undefined)) plans.delete(id)
  }
}

/** Ein Schritt im Lauf: erkennt Loop-Sprünge, bereitet den nächsten vor und meldet, was klingt. */
function step(): void {
  const { song } = useStudio.getState()
  if (!song || !sounding()) return
  let changed = false
  for (const [id, plan] of plans) {
    const at = place(song, midiTrack(song, id)!)
    const back = at.tick < (last.get(id) ?? 0) - 1
    last.set(id, at.tick)
    const next = prepareJump(back ? jumped(plan, at) : plan, at)
    put(id, next, at.tick)
    if (plans.get(id) !== plan) changed = true
  }
  if (changed) resend()
  show()
}

/** Gleicht Anzeige und Zeitgeber ab. */
function show(): void {
  const { song } = useStudio.getState()
  const tracks: Record<string, LiveTrack> = {}
  for (const [id, plan] of plans) {
    const track = midiTrack(song, id)
    if (!song || !track) continue
    // Im Stillstand zählt der Anfang des Plans, die Spur mit Versatz stünde sonst noch davor.
    const { tick } = sounding() ? place(song, track) : { tick: position() }
    tracks[id] = { now: nowOf(plan, tick), next: nextOf(plan, tick) }
  }
  const old = useLive.getState().tracks
  const ids = Object.keys(tracks)
  if (ids.length !== Object.keys(old).length || ids.some((id) => old[id]?.now !== tracks[id].now || old[id]?.next !== tracks[id].next)) useLive.setState({ tracks })

  const wanted = plans.size > 0 && sounding()
  if (wanted === ticking) return
  ticking = wanted
  last.clear()
  if (wanted) (ticker ??= workerTicker()).start(step)
  else ticker?.stop()
}

attachLive({
  song(song) {
    tidy(song)
    show()
    return song && liveSong(song, plans, usePlayer.getState().loop, cache)
  },
  moved(tick) {
    const { song } = useStudio.getState()
    last.clear()
    if (!song || plans.size === 0) return false
    for (const [id, plan] of plans) {
      const slot = goalOf(plan)
      if (slot === null) plans.delete(id)
      else plans.set(id, planAt({ song, tick, loop: null }, slot))
    }
    return true
  },
})

usePlayer.subscribe((now, before) => {
  const { song } = useStudio.getState()
  if (now.state === "stopped" && before.state !== "stopped" && plans.size > 0) {
    clear()
    resend()
  } else if (now.loop !== before.loop && song && plans.size > 0) {
    if (sounding()) for (const [id, plan] of plans) plans.set(id, loopChanged(plan, place(song, midiTrack(song, id)!)))
    resend()
  } else if (now.state !== before.state) show()
})
