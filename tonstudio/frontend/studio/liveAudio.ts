// Live-Umschalten auf Audiospuren mit Plätzen: Zeitplan → was wann klingt. Die Stücke rechnet engine/loopPieces.ts aus.
import type { AudioLane, LaneSpan, LiveAudioTrack } from "../engine/loopPieces"
import type { Loop } from "../engine/timeline"
import type { AudioTrack } from "../types"
import { afterJump, isPlace, STOP, type LivePlan, type LiveSegment } from "./livePlan"

/** Gleiche Eingaben liefern dasselbe Objekt, sonst rechnete der Motor bei jedem Zug am Regler neu. */
const known = new WeakMap<LivePlan, { inputs: unknown[]; lane: AudioLane }>()

export function liveAudio(track: AudioTrack, plan: LivePlan, loop: Loop | null, window: Loop): LiveAudioTrack {
  const inputs = [track.slots, loop?.from, window]
  let entry = known.get(plan)
  if (!entry || entry.inputs.some((v, i) => v !== inputs[i])) known.set(plan, entry = { inputs, lane: { spans: spansOf(track, plan, loop), window } })
  return { ...track, lane: entry.lane }
}

function spansOf(track: AudioTrack, { segments, cut, jump, wish }: LivePlan, loop: Loop | null): LaneSpan[] {
  if (cut === undefined || !loop) return lay(track, segments, 0, Infinity)
  // Kurz vor dem Loop-Sprung liegt vorn schon, was danach kommt, siehe liveSong.ts.
  return [...lay(track, [{ from: loop.from, slot: afterJump({ segments, jump, wish }) }], 0, cut), ...lay(track, segments, cut, Infinity)]
}

function lay(track: AudioTrack, segments: readonly LiveSegment[], low: number, high: number): LaneSpan[] {
  return segments.flatMap(({ from: origin, slot }, i): LaneSpan[] => {
    const [from, to] = [Math.max(origin, low), Math.min(segments[i + 1]?.from ?? Infinity, high)]
    const loop = isPlace(slot) ? track.slots?.[slot] : null
    return slot === STOP || loop === undefined || to <= from ? [] : [{ from, to, origin, loop }]
  })
}
