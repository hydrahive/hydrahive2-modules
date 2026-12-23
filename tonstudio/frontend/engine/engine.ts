// Klangmotor: verteilt Spuren auf Synth-Instanzen und führt jede über ihren eigenen Kanalzug zur Summe.
import type { MidiEvent } from "../types"
import { assignChannels, type ChannelSlot } from "./channelMap"
import { EngineError } from "./errors"
import { SynthInstance } from "./instance"
import { addWorklet, loadLibrary, type SpessaLib } from "./library"
import { audibleIds, Strip, type StripSettings } from "./strip"
import type { EngineTrack, LoadBank, StudioEngine } from "./types"

const RESUME_TIMEOUT_MS = 1000

/** Braucht vorher einen Klick auf der Seite, sonst sperrt der Browser den Ton (`audio_blocked`). */
export async function createEngine(ctx: AudioContext, loadBank: LoadBank): Promise<StudioEngine> {
  await addWorklet(ctx)
  const { lib } = await loadLibrary()
  await unlock(ctx)
  return new Engine(ctx, lib, loadBank)
}

/** `resume()` meldet eine Sperre nicht, es wartet einfach endlos. */
async function unlock(ctx: AudioContext): Promise<void> {
  if (ctx.state !== "running") {
    const timeout = new Promise<void>((done) => setTimeout(done, RESUME_TIMEOUT_MS))
    await Promise.race([ctx.resume().catch(() => undefined), timeout])
  }
  if ((ctx.state as AudioContextState) !== "running") throw new EngineError("audio_blocked")
}

interface Voice {
  slot: ChannelSlot
  synth: SynthInstance
  strip: Strip
}

class Engine implements StudioEngine {
  readonly output: GainNode
  private readonly ctx: AudioContext
  private readonly lib: SpessaLib
  private readonly loadBank: LoadBank
  private readonly synths = new Map<number, SynthInstance>()
  private readonly voices = new Map<string, Voice>()
  /** Änderungen laufen nacheinander, auch wenn eine Klangbank noch lädt. */
  private queue: Promise<unknown> = Promise.resolve()
  private disposed = false

  constructor(ctx: AudioContext, lib: SpessaLib, loadBank: LoadBank) {
    this.ctx = ctx
    this.lib = lib
    this.loadBank = loadBank
    this.output = new GainNode(ctx)
    this.output.connect(ctx.destination)
  }

  setTracks(tracks: EngineTrack[]): Promise<void> {
    const run = this.queue.then(() => this.apply(tracks))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async apply(tracks: EngineTrack[]): Promise<void> {
    if (this.disposed) return
    const slots = assignChannels(tracks, new Map([...this.voices].map(([id, v]) => [id, v.slot])))
    const audible = audibleIds(tracks)
    const settings = (t: EngineTrack): StripSettings => ({ gainDb: t.gainDb, pan: t.pan, audible: audible.has(t.id) })

    // Was ohne Laden geht, zuerst: Stumm, Solo und Lautstärke warten nicht auf eine Klangbank.
    for (const id of [...this.voices.keys()]) if (!slots.has(id)) this.remove(id)
    for (const t of tracks) this.voices.get(t.id)?.strip.set(settings(t))

    const groups = new Map<number, EngineTrack[]>()
    for (const t of tracks) {
      const { instance } = slots.get(t.id)!
      groups.set(instance, [...(groups.get(instance) ?? []), t])
    }
    const failures = await Promise.all([...groups].map(([instance, group]) => {
      const synth = this.synths.get(instance) ?? new SynthInstance(this.ctx, this.lib)
      this.synths.set(instance, synth)
      return synth.loadBanks(group.map((t) => t.soundfont), this.loadBank)
    }))
    if (this.disposed) return

    for (const t of tracks) {
      const slot = slots.get(t.id)!
      const synth = this.synths.get(slot.instance)!
      synth.setInstrument(slot.channel, t)
      let voice = this.voices.get(t.id)
      if (!voice) {
        voice = { slot, synth, strip: new Strip(this.ctx, this.output, settings(t)) }
        synth.connect(slot.channel, voice.strip.input)
      }
      voice.slot = slot
      this.voices.set(t.id, voice)
    }
    const failure = failures.find((f) => f !== null)
    if (failure) throw failure
  }

  private remove(id: string): void {
    const voice = this.voices.get(id)
    if (!voice) return
    voice.synth.release(voice.slot.channel, voice.strip.input)
    voice.strip.dispose()
    this.voices.delete(id)
  }

  noteOn(trackId: string, pitch: number, velocity: number, time = 0): void {
    const v = this.voices.get(trackId)
    v?.synth.noteOn(v.slot.channel, pitch, velocity, time)
  }

  noteOff(trackId: string, pitch: number, time = 0): void {
    const v = this.voices.get(trackId)
    v?.synth.noteOff(v.slot.channel, pitch, time)
  }

  event(trackId: string, ev: MidiEvent, time = 0): void {
    const v = this.voices.get(trackId)
    v?.synth.event(v.slot.channel, ev, time)
  }

  resetTrack(trackId: string, time = 0): void {
    const v = this.voices.get(trackId)
    v?.synth.resetChannel(v.slot.channel, time)
  }

  level(trackId: string): number {
    return this.voices.get(trackId)?.strip.peak() ?? 0
  }

  panic(): void {
    for (const synth of this.synths.values()) synth.silenceAll()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    // Bricht auch ein laufendes Laden ab, auf das die Warteschlange sonst noch wartet
    for (const synth of this.synths.values()) synth.destroy()
    await this.queue
    for (const v of this.voices.values()) v.strip.dispose()
    this.voices.clear()
    this.synths.clear()
    this.output.disconnect()
  }
}
