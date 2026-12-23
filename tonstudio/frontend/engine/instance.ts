// Eine Synth-Instanz der Bibliothek: 16 Kanäle, eigene Klangbänke. Der Summen-Ausgang bleibt unverbunden, jeder Kanal
// geht einzeln in seinen Kanalzug.
import type { FlatEvent } from "../core/flatten"
import type { MidiEvent } from "../types"
import { BUILTIN, freeOffset, patchOf, shiftBank, type Patch } from "./banks"
import { CHANNELS } from "./channelMap"
import { EngineError } from "./errors"
import type { SpessaCore, SpessaLib } from "./library"
import { Preloader } from "./preload"
import type { EngineTrack, LoadBank } from "./types"

type Synth = InstanceType<SpessaLib["WorkletSynthesizer"]>
type Controller = Parameters<Synth["controllerChange"]>[1]

/** So lange gilt eine Klangbank als nicht ladbar. Sonst löst jeder Lautstärke-Zug einen neuen Versuch aus. */
const RETRY_MS = 5000

/** So lange nach der letzten Note gilt der Song noch als laufend */
const PLAYING_S = 2

const CC_BANK = 0
const CC_SOUND_OFF = 120
const CC_RESET = 121
const rpn = (id: number, value: number): [number, number][] => [[101, 0], [100, id], [6, value], [38, 0]]
/**
 * Was CC 121 laut MIDI-Norm nicht zurücksetzt: Lautstärke, Panorama, die Klangregler 71–78, mehrstimmiges Spiel (127)
 * sowie Umfang des Tonhöhenrads und Stimmung. Am Ende ist kein Parameter mehr angewählt.
 */
const CHANNEL_DEFAULTS: [number, number][] = [
  [7, 100], [10, 64], ...Array.from({ length: 8 }, (_, i): [number, number] => [71 + i, 64]), [127, 0],
  ...rpn(0, 2), ...rpn(1, 64), ...rpn(2, 64), [101, 127], [100, 127],
]

export class SynthInstance {
  private readonly synth: Synth
  private readonly banks = new Map<string, number>()
  private readonly failed = new Map<string, { error: unknown; at: number }>()
  /** Zuletzt gesetztes Instrument je Kanal. So stört ein Lautstärke-Zug keinen Instrumentwechsel im Song. */
  private readonly applied = new Map<number, Patch>()
  private readonly offsets = new Map<number, number>()
  /** Vorausgeplante Noten. Die Bibliothek kann sie nicht zurücknehmen, siehe `silence`. */
  private planned: { channel: number; time: number }[] = []
  private lastNote = -Infinity
  private readonly lib: SpessaLib
  private readonly core: SpessaCore
  private preloader: Preloader | null = null

  constructor(ctx: AudioContext, { lib, core }: { lib: SpessaLib; core: SpessaCore }) {
    this.lib = lib
    this.core = core
    try {
      this.synth = new lib.WorkletSynthesizer(ctx, { eventsEnabled: false })
    } catch (e) {
      throw new EngineError("library_unavailable", e)
    }
    // Hall und Chorus landen nur im unverbundenen Summen-Ausgang, kosten aber Rechenzeit.
    this.synth.setSystemParameter("effectsEnabled", false)
  }

  /** Lädt fehlende Bänke. Gibt den ersten Fehler zurück, statt die übrigen Bänke liegen zu lassen. */
  async loadBanks(ids: Iterable<string>, load: LoadBank): Promise<unknown> {
    const wanted = new Set(ids)
    let failed: unknown = null
    await this.synth.isReady
    for (const id of wanted) {
      if (this.banks.has(id)) continue
      const before = this.failed.get(id)
      if (before && Date.now() - before.at < RETRY_MS) {
        failed ??= before.error
        continue
      }
      try {
        const file = await load(id)
        const offset = freeOffset(id, this.banks.values()) ?? (await this.evict(wanted))
        // Kopie, weil der Worklet den Puffer übernimmt und er danach leer ist
        await this.synth.soundBankManager.addSoundBank(file.slice(0), id, offset)
        this.banks.set(id, offset)
        this.failed.delete(id)
        // Eine neue Bank setzt alle Kanäle der Instanz zurück: Instrumente danach neu setzen.
        this.applied.clear()
        this.preloader?.forget()
      } catch (e) {
        const error = e instanceof EngineError ? e : new EngineError("soundfont_unavailable", e)
        this.failed.set(id, { error, at: Date.now() })
        failed ??= error
      }
    }
    // Ganz ohne Bank bliebe die Instanz stumm: dann spielt die mitgelieferte als Ersatz.
    if (failed && this.banks.size === 0 && !wanted.has(BUILTIN)) await this.loadBanks([BUILTIN], load)
    return failed
  }

  /** Alle Plätze belegt: eine Bank entfernen, die keine Spur mehr braucht. Bei 16 Kanälen gibt es immer eine. */
  private async evict(wanted: ReadonlySet<string>): Promise<number> {
    for (const [id, offset] of this.banks) {
      if (offset === 0 || wanted.has(id)) continue
      await this.synth.soundBankManager.deleteSoundBank(id)
      this.banks.delete(id)
      this.applied.clear()                  // auch das setzt alle Kanäle zurück
      this.preloader?.forget()
      return offset
    }
    throw new EngineError("soundfont_unavailable")
  }

  connect(channel: number, target: AudioNode): void {
    this.synth.connectChannel(target, channel)
  }

  /** Kanal freigeben und für die nächste Spur in Grundstellung bringen. */
  release(channel: number, target: AudioNode): void {
    this.silence(channel)
    this.synth.disconnectChannel(target, channel)
    this.applied.delete(channel)
    this.offsets.delete(channel)
    this.resetChannel(channel, 0)
  }

  /** Grundstellung samt Instrument der Spur, das ein Programmwechsel im Song überschrieben haben kann. */
  resetChannel(channel: number, time: number): void {
    this.cc(channel, CC_RESET, 0, time)
    for (const [cc, value] of CHANNEL_DEFAULTS) this.cc(channel, cc, value, time)
    const patch = this.applied.get(channel)
    if (!patch) return
    this.selectBank(channel, patch, time)
    this.synth.programChange(channel, patch.program, { time })
  }

  private selectBank(channel: number, patch: Patch, time = 0): void {
    this.cc(channel, CC_BANK, patch.msb, time)
    this.cc(channel, 32, patch.lsb, time)
  }

  /** Klingt etwas, oder ist etwas geplant? Eine Pause im Song zählt noch mit, `silenceAll` beendet es sofort. */
  get busy(): boolean {
    return this.synth.voiceCount > 0 || this.lastNote > this.synth.currentTime - PLAYING_S
  }

  /** Entpackt die Klänge einer Spur vorab. Danach kostet ihr erster Anschlag nicht mehr als jeder andere. */
  preload(track: EngineTrack, events: readonly FlatEvent[], busy: () => boolean, stale: () => boolean): Promise<boolean> {
    this.preloader ??= new Preloader(this.lib, this.core, this.synth)
    const offset = this.banks.get(track.soundfont) ?? 0
    return this.preloader.load(events, patchOf(track, offset), offset, busy, stale)
  }

  setInstrument(channel: number, track: EngineTrack): void {
    const offset = this.banks.get(track.soundfont) ?? 0
    const patch = patchOf(track, offset)
    this.offsets.set(channel, offset)
    if (JSON.stringify(this.applied.get(channel)) === JSON.stringify(patch)) return
    this.applied.set(channel, patch)
    this.selectBank(channel, patch)
    this.synth.midiChannels[channel].setDrums(patch.drums)
    this.synth.programChange(channel, patch.program)
  }

  noteOn(channel: number, pitch: number, velocity: number, time: number): void {
    const now = this.synth.currentTime
    this.lastNote = Math.max(this.lastNote, time, now)
    if (time > now) {
      if (this.planned.length >= 512) this.planned = this.planned.filter((p) => p.time > now)
      this.planned.push({ channel, time })
    }
    this.synth.noteOn(channel, pitch, velocity, { time })
  }

  noteOff(channel: number, pitch: number, time: number): void {
    this.synth.noteOff(channel, pitch, { time })
  }

  event(channel: number, ev: MidiEvent, time: number): void {
    const at = { time }
    switch (ev[1]) {
      case "cc":
        // Bankwechsel im Song meinen die Bank der Spur, nicht die verschobene Nummer
        this.cc(channel, ev[2], ev[2] === CC_BANK ? shiftBank(ev[3], this.offsets.get(channel) ?? 0) : ev[3], time)
        break
      case "bend":
        this.synth.pitchWheel(channel, ev[2], at)
        break
      case "program":
        this.synth.programChange(channel, ev[2], at)
        break
      case "pressure":
        this.synth.channelPressure(channel, ev[2], at)
    }
  }

  /** Sofort still. Geplante Noten bekommen zum selben Zeitpunkt ein „Ton aus“ hinterher und bleiben unhörbar. */
  silence(channel: number): void {
    this.cc(channel, CC_SOUND_OFF, 0)
    this.cc(channel, CC_RESET, 0)
    const now = this.synth.currentTime
    for (const p of this.planned) {
      if (p.channel === channel && p.time > now) this.cc(channel, CC_SOUND_OFF, 0, p.time)
    }
    this.planned = this.planned.filter((p) => p.channel !== channel)
  }

  silenceAll(): void {
    this.lastNote = -Infinity
    for (let channel = 0; channel < CHANNELS; channel++) this.silence(channel)
  }

  destroy(): void {
    this.synth.destroy()
  }

  private cc(channel: number, controller: number, value: number, time = 0): void {
    this.synth.controllerChange(channel, controller as Controller, value, { time })
  }
}
