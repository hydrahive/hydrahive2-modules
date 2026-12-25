// Abzweig für MIDI-Geräte: Was der Ablaufplaner an den Motor sendet, geht auch hier hindurch, mit Uhrzeit. Von Hand
// Gespieltes und Vorgehörtes gehen direkt an den Motor und damit nie hinaus, auch nicht zurück aufs selbe Gerät.
import type { MidiEvent, Song } from "../types"
import type { Timeline } from "./timeline"
import type { StudioEngine } from "./types"

export interface MidiTap {
  setSong(song: Song): void
  /** Die Spur soll im Studio nicht klingen, weil ihr Gerät es tut. */
  silent(trackId: string): boolean
  noteOn(trackId: string, pitch: number, velocity: number, time: number): void
  noteOff(trackId: string, pitch: number, time: number): void
  event(trackId: string, event: MidiEvent, time: number): void
  reset(trackId: string, time: number): void
  /** Der Song erklingt ab der Uhrzeit `at`. */
  begin(at: number): void
  /** Nach jedem Planen, wie `SchedulerHooks.planned` */
  plan(line: Timeline, limit: number): void
  /**
   * Alles aus. Gibt die früheste Uhrzeit für einen neuen Start zurück: Manches Gesendete lässt sich nicht zurücknehmen.
   * `all`: auch an Geräte, an die gerade nichts geht.
   */
  stop(all?: boolean): number
  /** Songende: Die letzten Töne klingen aus. */
  ended(): void
  dispose(): void
}

export function tapped(engine: StudioEngine, tap: MidiTap): StudioEngine {
  return {
    get output() { return engine.output },
    listenGain: (db) => engine.listenGain(db),
    setTracks: (tracks, events, mix) => engine.setTracks(tracks, events, mix),
    bus: (group) => engine.bus(group),
    send: (name) => engine.send(name),
    duck: (channel) => engine.duck(channel),
    strip: (owner) => engine.strip(owner),
    tempo: (quarter, at) => engine.tempo(quarter, at),
    reduction: () => engine.reduction(),
    busLevel: (group) => engine.busLevel(group),
    input: (trackId) => engine.input(trackId),
    level: (trackId) => engine.level(trackId),
    dispose: () => engine.dispose(),
    noteOn(trackId, pitch, velocity, time = 0) {
      if (!tap.silent(trackId)) engine.noteOn(trackId, pitch, velocity, time)
      tap.noteOn(trackId, pitch, velocity, time)
    },
    // Das Ende geht immer an beide: „stumm“ kann sich mitten im Ton ändern.
    noteOff(trackId, pitch, time = 0) {
      engine.noteOff(trackId, pitch, time)
      tap.noteOff(trackId, pitch, time)
    },
    event(trackId, event, time = 0) {
      engine.event(trackId, event, time)
      tap.event(trackId, event, time)
    },
    resetTrack(trackId, time = 0) {
      engine.resetTrack(trackId, time)
      tap.reset(trackId, time)
    },
    // Der Transport stoppt den Abzweig selbst: Er braucht die Uhrzeit zurück.
    panic: () => engine.panic(),
  }
}
