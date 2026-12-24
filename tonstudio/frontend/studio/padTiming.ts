// Wann beginnt und endet die Aufnahme in einen Launchpad-Platz? Uhrzeiten des AudioContext, ohne den Zeitversatz der Spur.
import { barAt } from "../core/bars"
import type { Timeline } from "../engine/timeline"
import type { MidiTrack, SlotName, Song } from "../types"
import { place, planOf } from "./live"
import { secondsTo, secondsToSwitch } from "./livePlan"
import { usePlayer } from "./player"

const onBar = (song: Song, tick: number) => tick - barAt(song.signature_map, tick).start < 0.01

/** Beginnt die Wiedergabe erst, gilt ihr Anfang, wenn er auf einem Taktstrich liegt, sonst das nächste Taktende. */
export function startTime(song: Song, line: Timeline, now: number): number {
  const from = Math.max(now, line.start)
  const tick = line.tickAt(from)
  const at = { song, tick, loop: usePlayer.getState().loop }
  return now <= line.start && onBar(song, tick) ? line.start : from + secondsToSwitch(at)
}

/** Uhrzeit, zu der der Platz laut Zeitplan übernimmt, ohne den Zeitversatz der Spur */
export function endTime(slot: SlotName, song: Song, track: MidiTrack, now: number): number {
  const plan = planOf(track.id)
  const at = place(song, track)
  const segment = plan?.segments.findLast((s) => s.slot === slot)
  const seconds = segment ? secondsTo(at, segment.from) : plan?.jump === slot && at.loop ? secondsTo(at, at.loop.to) : secondsToSwitch(at)
  return now + seconds - track.delay_ms / 1000
}
