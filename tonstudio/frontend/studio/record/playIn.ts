// Eingang für alles, was von Hand gespielt wird: PC-Tastatur, Klaviatur, Pads und MIDI-Geräte. Es klingt sofort, wird kurz
// gemerkt und geht an die Aufnahme. Gesendet wird direkt an den Motor, nicht durch den Ablaufplaner.
import { rememberPlayed } from "../../core/playBuffer"
import type { MidiTrack } from "../../types"
import { audio, loadAudio, type StudioAudio } from "../player"
import { useStudio } from "../store"
import type { PlayEvent } from "./playEvents"

interface Held {
  trackId: string
  /** Wie im Pattern */
  pitch: number
  /** Taste im Motor, samt `transpose` der Spur. `null`: klingt (noch) nicht oder als Sample, das von selbst endet */
  key: number | null
}
const held = new Map<string, Held>()
const buffers = new Map<string, readonly PlayEvent[]>()

type Hook = (trackId: string, event: PlayEvent) => void
const recorders: Hook[] = []
/** Aufnahme im Song und in einen Launchpad-Platz. Jede nimmt nur, was zu ihr gehört, es läuft höchstens eine. */
export const attachRecorder = (hook: Hook): void => { recorders.push(hook) }

type Watcher = (trackId: string, pitch: number, down: boolean) => void
const watchers = new Set<Watcher>()
/** Meldet gedrückte und losgelassene Tasten, egal woher sie kommen. Liefert die Abmeldung. */
export function watchPlayed(watcher: Watcher): () => void {
  watchers.add(watcher)
  return () => void watchers.delete(watcher)
}

const nameOf = (trackId: string, pitch: number) => `${pitch} ${trackId}`
const trackOf = (id: string) => useStudio.getState().song?.tracks.find((t): t is MidiTrack => t.id === id && t.kind === "midi")

/**
 * `event.time` ist die Stelle, die beim Spielen zu hören war (`heardAt`), sie zählt für die Aufnahme. Klingen soll es
 * dagegen jetzt. Direkt aus dem Tastendruck oder Klick aufrufen, sonst sperrt der Browser den ersten Ton.
 */
export function playIn(trackId: string, event: PlayEvent): void {
  if (!trackOf(trackId)) return
  sound(trackId, event)
  // Vor dem ersten Ton steht die Uhr noch, alles läge auf derselben Stelle.
  if (event.time > 0) buffers.set(trackId, rememberPlayed(buffers.get(trackId) ?? [], event))
  for (const hook of recorders) hook(trackId, event)
}

function sound(trackId: string, event: PlayEvent): void {
  const now = audio()
  // Der Motor kennt eine Spur erst, wenn ihr Klang geladen ist.
  const ready = now !== null && now.engine.input(trackId) !== null
  if (event.type === "off") return letGo(nameOf(trackId, event.pitch))
  if (event.type !== "on") {
    if (ready) now.transport.control(trackId, event.type === "cc" ? [0, "cc", event.controller, event.value] : [0, "bend", event.value])
    else void loadAudio()
    return
  }
  const name = nameOf(trackId, event.pitch)
  letGo(name)
  const mine: Held = { trackId, pitch: event.pitch, key: null }
  held.set(name, mine)
  for (const w of watchers) w(trackId, event.pitch, true)
  if (ready) return strike(now, mine, event.pitch, event.velocity)
  // Lädt es noch, klingt der Ton danach nur, wenn die Taste dann noch gedrückt ist.
  void loadAudio().then((loaded) => { if (loaded && held.get(name) === mine) strike(loaded, mine, event.pitch, event.velocity) })
}

function strike({ ctx, engine, transport }: StudioAudio, mine: Held, pitch: number, velocity: number): void {
  const track = trackOf(mine.trackId)
  if (!track) return
  const loud = Math.min(127, Math.max(1, velocity + track.velocity_offset))
  if (transport.audition(track.id, [pitch], loud, true).length === 0) return
  const key = pitch + track.transpose
  if (key < 0 || key > 127) return
  mine.key = key
  engine.noteOn(track.id, key, loud, ctx.currentTime)
}

function letGo(name: string): void {
  const old = held.get(name)
  held.delete(name)
  if (old) for (const w of watchers) w(old.trackId, old.pitch, false)
  const now = audio()
  if (old && old.key !== null && now) now.engine.noteOff(old.trackId, old.key, now.ctx.currentTime)
}

/** Lässt alle Tasten los, `trackId`: nur die einer Spur. */
export function releaseAll(trackId?: string): void {
  for (const [name, h] of [...held]) if (trackId === undefined || h.trackId === trackId) letGo(name)
}

/** Zuletzt auf der Spur Gespieltes */
export const playedOn = (trackId: string): readonly PlayEvent[] => buffers.get(trackId) ?? []
/** `until`: nur, was bis zu dieser Uhrzeit gespielt wurde */
export const forgetPlayed = (trackId: string, until = Infinity): void => void buffers.set(trackId, playedOn(trackId).filter((e) => e.time > until))

/** Die Uhr ist gleich eine andere: Alte Zeiten gelten nicht mehr. */
export function resetPlayed(): void {
  releaseAll()
  buffers.clear()
}

useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id !== before?.id) {          // Spuren heißen in jedem Song „t1“, „t2“ …
    releaseAll()
    buffers.clear()
  } else if (song?.tracks !== before?.tracks) {
    const ids = new Set(song?.tracks.map((t) => t.id))
    for (const h of [...held.values()]) if (!ids.has(h.trackId)) releaseAll(h.trackId)
  }
})
