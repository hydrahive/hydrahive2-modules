// Spielt eigene Samples vor dem Kanalzug der Spur, live und im Render mit derselben Rechnung. Ein Sample klingt aus, egal
// wie lang seine Note ist. Lautstärke, Ausdruck und Panorama des Kanals (CC 7, 11, 10) wirken wie beim Synthesizer.
import type { MidiEvent, Pad, Song } from "../types"
import type { SampleOutput } from "./lane"
import { dbToGain } from "./strip"

/** Blende gegen Knacken, wo ein Klang abgeschnitten wird */
export const CUT_S = 0.005
/** Blende am Loop-Sprung: Der Klang reißt nicht ab, stapelt sich aber auch nicht von Runde zu Runde. */
const LOOP_FADE_S = 0.25
const FADE_IN_S = 0.001
/** So lange darf ein Sample nach dem Songende noch klingen */
const TAIL_S = 10
/** So lange nach dem Songende ist spätestens alles still */
export const AFTER_END_S = TAIL_S + LOOP_FADE_S
/** Stimmen je Spur, danach weicht die älteste */
export const MAX_VOICES = 32
/** Glättet Sprünge der Regler */
const SMOOTH_S = 0.005
/** Grundstellung nach GM: Dort klingt ein Sample unverändert. */
const REGS = { volume: 100, expression: 127, pan: 64 }

interface Bus {
  target: AudioNode
  gain: GainNode
  pan: StereoPannerNode
}
/** Pegel zu einer Uhrzeit. Dazwischen verläuft er gerade. */
type Point = readonly [time: number, level: number]

function levelAt(points: readonly Point[], time: number): number {
  const next = points.findIndex(([t]) => t > time)
  if (next < 0) return points[points.length - 1][1]
  if (next === 0) return points[0][1]
  const [[t0, a], [t1, b]] = [points[next - 1], points[next]]
  return a + ((b - a) * (time - t0)) / (t1 - t0)
}

interface Voice {
  trackId: string
  pitch: number
  choke: number
  source: AudioBufferSourceNode
  envelope: GainNode
  /** Hüllkurve, wie sie geplant ist. Der Browser verrät sie nicht im Voraus. */
  points: Point[]
  start: number
  end: number
  audition: boolean
}

/** Dauer eines Samples mit Ausschnitt und Tonhöhe, 0: Der Anfang liegt hinter dem Ende der Datei. */
export function padSeconds({ start_s, end_s, tune }: Pad, duration: number): number {
  return Math.max(0, Math.min(end_s ?? duration, duration) - start_s) / 2 ** (tune / 12)
}

export class PadPlayer implements SampleOutput {
  private readonly ctx: BaseAudioContext
  private readonly input: (trackId: string) => AudioNode | null
  private readonly buffer: (source: string) => AudioBuffer | undefined
  private pads = new Map<string, Partial<Record<string, Pad>>>()
  private readonly regs = new Map<string, typeof REGS>()
  private readonly buses = new Map<string, Bus>()
  private readonly voices = new Set<Voice>()

  constructor(ctx: BaseAudioContext, input: (trackId: string) => AudioNode | null, buffer: (source: string) => AudioBuffer | undefined) {
    this.ctx = ctx
    this.input = input
    this.buffer = buffer
  }

  /** Neue Einstellungen gelten ab dem nächsten Anschlag. Gelöschte Spuren verstummen. */
  setSong(song: Song): void {
    const midi = song.tracks.flatMap((t) => (t.kind === "midi" ? [t] : []))
    const ids = new Set(midi.map((t) => t.id))
    this.pads = new Map(midi.map((t) => [t.id, t.pads ?? {}]))
    for (const v of this.voices) if (!ids.has(v.trackId)) this.end(v, this.ctx.currentTime, CUT_S)
    for (const id of this.buses.keys()) if (!ids.has(id)) this.dropBus(id)
  }

  hit(trackId: string, pitch: number, velocity: number, time: number, audition = false): boolean {
    const pad = this.pads.get(trackId)?.[pitch]
    const buffer = pad && this.buffer(pad.source_rel)
    const bus = buffer && this.bus(trackId)
    if (!bus) return false
    const start = Math.max(time, this.ctx.currentTime)
    const mine = [...this.voices].filter((v) => v.trackId === trackId && v.end > start)
    if (pad.choke > 0) for (const v of mine) if (v.choke === pad.choke) this.end(v, start, CUT_S)
    const sounding = mine.filter((v) => v.end > start + CUT_S).sort((a, b) => a.start - b.start)
    for (const v of sounding.slice(0, Math.max(0, sounding.length - MAX_VOICES + 1))) this.end(v, start, CUT_S)

    const seconds = padSeconds(pad, buffer.duration)
    if (seconds <= 0) return true
    const rate = 2 ** (pad.tune / 12)
    // Anschlag wie bei der Klangbank: quadratisch, 127 ist die volle Lautstärke
    const level = dbToGain(pad.gain_db) * (velocity / 127) ** 2
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: rate })
    const envelope = new GainNode(this.ctx, { gain: level })
    const pan = new StereoPannerNode(this.ctx, { pan: pad.pan })
    source.connect(envelope).connect(pan).connect(bus.gain)
    const end = start + seconds
    const points: Point[] = pad.start_s > 0 ? [[start, 0], [start + Math.min(FADE_IN_S, seconds / 2), level]] : [[start, level]]
    if (pad.end_s !== null && pad.end_s < buffer.duration) points.push([end - Math.min(CUT_S, seconds / 2), level], [end, 0])
    envelope.gain.setValueAtTime(points[0][1], start)
    for (const [time, value] of points.slice(1)) envelope.gain.linearRampToValueAtTime(value, time)
    source.start(start, pad.start_s, seconds * rate)
    const voice: Voice = { trackId, pitch, choke: pad.choke, source, envelope, points, start, end, audition }
    this.voices.add(voice)
    source.onended = () => {
      pan.disconnect()
      this.voices.delete(voice)
    }
    return true
  }

  /** Regler des Kanals. Alles andere (Pedal, Tonhöhenrad, Instrumentwechsel) gilt für Samples nicht. */
  event(trackId: string, event: MidiEvent, time: number): void {
    if (event[1] !== "cc") return
    const [, , cc, value] = event
    const change = { 7: { volume: value }, 11: { expression: value }, 10: { pan: value }, 121: { expression: REGS.expression } }[cc]
    if (change) this.regulate(trackId, { ...(this.regs.get(trackId) ?? REGS), ...change }, time)
  }

  reset(trackId: string, time: number): void {
    this.regulate(trackId, REGS, time)
  }

  wrapped(trackId: string, time: number): void {
    for (const v of this.voices) if (v.trackId === trackId) this.end(v, time, LOOP_FADE_S)
  }

  removed(trackId: string, time: number): void {
    for (const v of this.voices) if (v.trackId === trackId) this.end(v, time, CUT_S)
  }

  /** Songende: Klänge dürfen ausklingen, aber nicht minutenlang. Im Render steht `time` schon vorher fest. */
  finish(time = this.ctx.currentTime): void {
    for (const v of this.voices) this.end(v, time + TAIL_S, LOOP_FADE_S)
  }

  /** Beendet, was nur vorgehört wird: Lange Samples stapeln sich sonst. `only`: nur diese Töne */
  endAudition(only?: readonly number[]): void {
    for (const v of this.voices) if (v.audition && (only?.includes(v.pitch) ?? true)) this.end(v, this.ctx.currentTime, CUT_S)
  }

  /** Sofort still, auch was erst geplant ist. Die Regler stehen wieder in Grundstellung. */
  stop(): void {
    for (const v of this.voices) this.end(v, this.ctx.currentTime, CUT_S)
    this.regs.clear()
    for (const { gain: { gain }, pan: { pan } } of this.buses.values()) {
      for (const param of [gain, pan]) param.cancelScheduledValues(0)
      gain.value = 1
      pan.value = 0
    }
  }

  dispose(): void {
    this.stop()
    for (const id of [...this.buses.keys()]) this.dropBus(id)
  }

  private regulate(trackId: string, regs: typeof REGS, time: number): void {
    this.regs.set(trackId, regs)
    const bus = this.buses.get(trackId)
    if (!bus) return
    const { gain, pan } = settings(regs)
    bus.gain.gain.setTargetAtTime(gain, time, SMOOTH_S)
    bus.pan.pan.setTargetAtTime(pan, time, SMOOTH_S)
  }

  private bus(trackId: string): Bus | null {
    const target = this.input(trackId)
    const old = this.buses.get(trackId)
    if (old?.target === target) return old
    if (old) this.dropBus(trackId)
    if (!target) return null
    const now = settings(this.regs.get(trackId) ?? REGS)
    const bus: Bus = { target, gain: new GainNode(this.ctx, { gain: now.gain }), pan: new StereoPannerNode(this.ctx, { pan: now.pan }) }
    bus.gain.connect(bus.pan).connect(target)
    this.buses.set(trackId, bus)
    return bus
  }

  private dropBus(trackId: string): void {
    const bus = this.buses.get(trackId)
    bus?.gain.disconnect()
    bus?.pan.disconnect()
    this.buses.delete(trackId)
  }

  /** Blendet ab `at` aus. Ein früheres Ende bleibt. */
  private end(v: Voice, at: number, fade: number): void {
    const time = Math.max(at, this.ctx.currentTime)
    if (time + fade >= v.end) return
    const { gain } = v.envelope
    if (time <= v.start) {
      gain.cancelScheduledValues(0)
      gain.value = 0
      v.source.stop()
      this.voices.delete(v)
      return
    }
    // Löschen nimmt auch die Blende weg, die gerade läuft: Der Klang spränge auf vollen Pegel zurück. Deshalb bis hierher neu.
    const now = levelAt(v.points, time)
    v.points = [...v.points.filter(([t]) => t < time), [time, now], [time + fade, 0]]
    gain.cancelScheduledValues(time)
    gain.linearRampToValueAtTime(now, time)
    gain.linearRampToValueAtTime(0, time + fade)
    v.source.stop(time + fade)
    v.end = time + fade
  }
}

/** Kurve wie im Synthesizer: quadratisch, bezogen auf die Grundstellung */
const settings = ({ volume, expression, pan }: typeof REGS) =>
  ({ gain: (volume / REGS.volume) ** 2 * (expression / 127) ** 2, pan: Math.max(-1, Math.min(1, (pan - 64) / 63)) })
