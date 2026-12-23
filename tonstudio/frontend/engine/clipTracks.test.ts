// Audio-Clips in der Wiedergabe. Nachgebildet sind nur die Klang-Bausteine des Browsers.
import { beforeEach, describe, expect, it, vi } from "vitest"
import { tempoClock } from "../core/time"
import type { Song } from "../types"
import { ClipTracks } from "./clipTracks"
import { FrozenPlayer } from "./frozenPlayer"
import type { Timeline } from "./timeline"

const starts: { at: number; offset: number; gain: number }[] = []
const param = (value = 0) => ({ value, setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), linearRampToValueAtTime: vi.fn() })
class Node {
  gain = param(); pan = param(); onended = null
  constructor(_ctx?: unknown, o?: { gain?: number }) { this.gain = param(o?.gain ?? 1) }
  connect(next: Node) { if (this instanceof Source) this.next = next; return next }
  next?: Node
  disconnect() {}
}
class Source extends Node {
  start(at: number, offset: number) { starts.push({ at, offset, gain: this.next!.gain.value }) }
  stop() {}
}
beforeEach(() => {
  starts.length = 0
  for (const name of ["GainNode", "StereoPannerNode", "ChannelSplitterNode", "AnalyserNode"]) vi.stubGlobal(name, Node)
  vi.stubGlobal("AudioBufferSourceNode", Source)
})

const song = (clip = {}) => ({ tracks: [{ id: "a", kind: "audio", gain_db: 0, pan: 0, mute: false, solo: false, clips: [{ id: "c", source_rel: "x.mp3", t_start: 1, src_start: 0.5, src_end: 9, gain_db: 0, fade_in: 0, fade_out: 0, ...clip }] }] }) as unknown as Song
const sound = { duration: 9 } as AudioBuffer

describe("Audio-Clips", () => {
  it("jeder Clip startet genau einmal, egal wie oft geplant wird, mit Ausschnitt und Lautstärke", () => {
    const ctx = { currentTime: 0 } as { currentTime: number } & BaseAudioContext
    const tracks = new ClipTracks(ctx, () => new Node() as unknown as AudioNode)
    const player = new FrozenPlayer(ctx, tracks)
    player.set(tracks.read(song({ gain_db: -20 }), () => sound), 0)
    const span = { at: 0, until: Infinity, second: 0, clock: tempoClock([]), jump: false }
    const line = { start: 0, spanAt: () => span, has: () => true } as unknown as Timeline
    for (; ctx.currentTime < 12; ctx.currentTime += 0.025) player.plan(line, ctx.currentTime + 0.15)
    expect(starts).toEqual([{ at: 1, offset: 0.5, gain: 0.1 }])
  })
  it("gleiches Material liefert dieselben Klänge, ohne Datei bleibt es still", () => {
    const tracks = new ClipTracks({} as BaseAudioContext, () => new Node() as unknown as AudioNode)
    const s = song()
    expect(tracks.read(s, () => undefined)[0].pieces).toEqual([])
    const [first] = tracks.read(s, () => sound)
    expect(first.pieces).toHaveLength(1)
    expect(tracks.read({ ...s, title: "neu" }, () => sound)[0]).toBe(first)
  })
})
