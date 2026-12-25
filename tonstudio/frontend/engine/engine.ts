// Klangmotor: verteilt Spuren auf Synth-Instanzen und führt jede über ihren eigenen Kanalzug in ihre Gruppe und die Summe.
import type { FlatEvent, TrackEvents } from "../core/flatten"
import type { MidiEvent } from "../types"
import type { SendName } from "../edit/effectModel"
import type { AutomationOwner } from "../edit/automation"
import type { Channel } from "../edit/effects"
import { dbToGain, ramp } from "./gain"
import { Buses, NEUTRAL, type MixSettings } from "./buses"
import { assignChannels, type ChannelSlot } from "./channelMap"
import { EngineError } from "./errors"
import { SynthInstance } from "./instance"
import { addWorklet, loadLibrary, type SpessaCore, type SpessaLib } from "./library"
import { audibleIds, Strip, type StripSettings } from "./strip"
import type { EngineTrack, LoadBank, StudioEngine } from "./types"

const RESUME_TIMEOUT_MS = 1000

/** Braucht vorher einen Klick auf der Seite, sonst sperrt der Browser den Ton (`audio_blocked`). */
export async function createEngine(ctx: AudioContext, loadBank: LoadBank): Promise<StudioEngine> {
  await addWorklet(ctx)
  const library = await loadLibrary()
  await unlock(ctx)
  return new Engine(ctx, library, loadBank)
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
  private readonly buses: Buses
  private readonly ctx: AudioContext
  private readonly library: { lib: SpessaLib; core: SpessaCore }
  private readonly loadBank: LoadBank
  private readonly synths = new Map<number, SynthInstance>()
  private readonly voices = new Map<string, Voice>()
  /** Änderungen laufen nacheinander, auch wenn eine Klangbank noch lädt. */
  private queue: Promise<unknown> = Promise.resolve()
  /** Zuletzt gewünschter Stand. Überholte Aufrufe werden übersprungen. */
  private latest: EngineTrack[] = []
  /** Mischung des neuesten Aufrufs. Ein älterer, der noch auf eine Klangbank wartet, darf sie nicht zurücknehmen. */
  private mix = new Map<string, StripSettings & Pick<EngineTrack, "group" | "sends">>()
  /** Was die Spuren spielen, soweit bekannt */
  private events = new Map<string, readonly FlatEvent[]>()
  private disposed = false
  private abort = (_reason: Error): void => undefined
  private readonly aborted: Promise<never>

  constructor(ctx: AudioContext, library: Engine["library"], loadBank: LoadBank) {
    this.ctx = ctx
    this.library = library
    this.loadBank = loadBank
    this.output = new GainNode(ctx)
    this.output.connect(ctx.destination)
    this.buses = new Buses(ctx, this.output)
    this.aborted = new Promise<never>((_, reject) => { this.abort = reject })
    this.aborted.catch(() => undefined)
  }

  listenGain(db: number): void {
    ramp(this.ctx, this.output.gain, dbToGain(db))
  }

  setTracks(tracks: EngineTrack[], events?: readonly TrackEvents[], mix: MixSettings = NEUTRAL): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    this.latest = tracks
    if (events) this.events = new Map(events.map((t) => [t.trackId, t.events]))
    // Sofort: Löschen, Stumm, Solo und Lautstärke warten nicht auf eine Klangbank.
    this.buses.set(mix)
    const audible = audibleIds(tracks.map(({ group: _, ...t }) => t), undefined)
    this.mix = new Map(tracks.map((t) => [t.id, { gainDb: t.gainDb, pan: t.pan, audible: audible.has(t.id), group: t.group, effects: t.effects, sends: t.sends }]))
    for (const [id, voice] of [...this.voices]) {
      const settings = this.mix.get(id)
      if (!settings) { this.remove(id); continue }
      voice.strip.set(settings)
      voice.strip.route(this.buses.input(settings.group))
      voice.strip.send(settings.sends, this.buses.send, false, this.buses.gainDb(settings.group))
    }
    const run = this.queue.then(() => this.apply(tracks))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async apply(tracks: EngineTrack[]): Promise<boolean> {
    if (this.disposed || tracks !== this.latest) return false
    const slots = assignChannels(tracks, new Map([...this.voices].map(([id, v]) => [id, v.slot])))
    for (const id of [...this.voices.keys()]) if (!slots.has(id)) this.remove(id)

    const groups = new Map<number, EngineTrack[]>()
    for (const t of tracks) {
      const { instance } = slots.get(t.id)!
      groups.set(instance, [...(groups.get(instance) ?? []), t])
    }
    const loads = await Promise.all([...groups].map(([instance, group]) => {
      const synth = this.synths.get(instance) ?? new SynthInstance(this.ctx, this.library)
      this.synths.set(instance, synth)
      return synth.loadBanks(group.map((t) => t.soundfont), this.load)
    })).catch((e) => {
      if (this.disposed) return []          // Beim Aufräumen meldet die Bibliothek offene Anfragen als Fehler
      throw e
    })
    if (this.disposed) return false
    const failure = loads.find((l) => l.failed !== null)
    let switched = loads.some((l) => l.reset)
    // Vor dem Instrumentwechsel: Bis die neuen Klänge bereit sind, spielt die Spur mit dem alten weiter. Hat eine neue
    // Bank im Lauf alle Kanäle zurückgesetzt, geht das nicht: Die Regler des Songs fehlen, bis dieser Aufruf fertig ist.
    const later = switched && this.busy()
    if (!later) {
      const done = await this.preload(tracks, slots)
      if (this.disposed) return false
      if (!done) {                          // der neuere Stand macht weiter
        if (failure) throw failure.failed
        return switched
      }
    }

    for (const t of tracks) {
      const settings = this.mix.get(t.id)
      if (!settings) continue               // inzwischen gelöscht
      const slot = slots.get(t.id)!
      const synth = this.synths.get(slot.instance)!
      switched = synth.setInstrument(slot.channel, t) || switched
      let voice = this.voices.get(t.id)
      if (!voice) {
        voice = { slot, synth, strip: new Strip(this.ctx, this.buses.input(settings.group), settings) }
        voice.strip.send(settings.sends, this.buses.send, true, this.buses.gainDb(settings.group))
        synth.connect(slot.channel, voice.strip.input)
      }
      voice.slot = slot
      this.voices.set(t.id, voice)
    }
    // Nachholen, ohne den Aufrufer warten zu lassen. Ein neuerer Stand bricht es ab und entpackt selbst.
    if (later) this.queue = this.queue.then(() => this.preload(tracks, slots))
    if (failure) throw failure.failed
    return switched
  }

  private busy(): boolean {
    return [...this.synths.values()].some((s) => s.busy)
  }

  /** Gibt `false` zurück, wenn ein neuerer Stand übernimmt. Scheitert es, entpackt eben der erste Anschlag. */
  private preload(tracks: EngineTrack[], slots: ReadonlyMap<string, ChannelSlot>): Promise<boolean> {
    return Promise.race([this.unpack(tracks, slots), this.aborted]).catch(() => true)
  }

  /** Nacheinander, denn alle Instanzen rechnen im selben Audio-Thread. */
  private async unpack(tracks: EngineTrack[], slots: ReadonlyMap<string, ChannelSlot>): Promise<boolean> {
    const stale = () => this.disposed || tracks !== this.latest
    for (const t of tracks) {
      const events = this.events.get(t.id)
      if (events && !(await this.synths.get(slots.get(t.id)!.instance)!.preload(t, events, () => this.busy(), stale))) return false
    }
    return true
  }

  /** Laden, das `dispose` abbricht. Der Download selbst läuft im Hintergrund aus und landet im Browser-Speicher. */
  private readonly load: LoadBank = async (id) => {
    if (this.disposed) throw new EngineError("soundfont_unavailable")
    return Promise.race([this.loadBank(id), this.aborted])
  }

  private remove(id: string): void {
    const voice = this.voices.get(id)
    if (!voice) return
    voice.synth.release(voice.slot.channel, voice.strip.input)
    voice.strip.dispose()
    this.voices.delete(id)
  }

  input(trackId: string): AudioNode | null {
    return this.voices.get(trackId)?.strip.input ?? null
  }

  bus(group?: string): AudioNode {
    return this.buses.input(group)
  }

  send(name: SendName): AudioNode {
    return this.buses.send(name)
  }

  strip(owner: AutomationOwner): Strip | null {
    return owner.kind === "track" ? this.voices.get(owner.id)?.strip ?? null : this.buses.strip(owner.kind === "group" ? owner.id : undefined)
  }

  duck({ kind, id }: Channel): AudioParam | null {
    return kind === "group" ? this.buses.duck(id) : this.voices.get(id)?.strip.duck ?? null
  }

  tempo(quarter: number, at?: number): void {
    this.buses.tempo(quarter, at)
  }

  busLevel(group?: string): number {
    return this.buses.level(group)
  }

  reduction(): number {
    return this.buses.reduction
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
    this.buses.hush()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    // Beides bricht ab, worauf die Warteschlange sonst noch wartet: den Download und Anfragen an den Worklet
    this.abort(new EngineError("soundfont_unavailable"))
    for (const synth of this.synths.values()) synth.destroy()
    await this.queue
    for (const v of this.voices.values()) v.strip.dispose()
    this.voices.clear()
    this.synths.clear()
    this.buses.dispose()
    this.output.disconnect()
  }
}
