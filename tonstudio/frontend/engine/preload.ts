// Entpackt die Klänge eines Songs, bevor sie erklingen. Die Bibliothek tut das sonst beim ersten Anschlag im
// Audio-Thread. Bis zu 5 ms je Sample: Setzen viele neue Klänge zugleich ein, setzt die Ausgabe aus.
import type { FlatEvent } from "../core/flatten"
import { shiftBank, type Patch } from "./banks"
import type { SpessaCore, SpessaLib } from "./library"

type Synth = InstanceType<SpessaLib["WorkletSynthesizer"]>
type Sequencer = InstanceType<SpessaLib["Sequencer"]>
type Status = Parameters<InstanceType<SpessaCore["MIDIBuilder"]>["addEvent"]>[2]

/** Tasten je Auftrag, solange nichts klingt */
const IDLE_KEYS = 64
/** Klingt etwas, kommt eine Taste nach der anderen, mit Pause: So passt das Entpacken zwischen die Ausgabepuffer. */
const BUSY_PAUSE_MS = 5
const [NOTE_ON, CC, PROGRAM] = [0x90, 0xb0, 0xc0]
const DRUM_CHANNEL = 9

/** Eine Taste eines Instruments mit allen Anschlagstärken, die vorkommen */
export interface Key {
  patch: Patch
  pitch: number
  velocities: Set<number>
}

/** Welche Klänge eine Spur braucht, auch nach Instrumentwechseln im Song. `offset` ist der Versatz ihrer Klangbank. */
export function keysOf(events: readonly FlatEvent[], start: Patch, offset: number): Key[] {
  const keys = new Map<string, Key>()
  let patch = start
  let { msb, lsb } = start
  /** Angewählter Parameter (RPN) und Verschiebung in Halbtönen, die er setzen kann */
  let rpn = [127, 127]
  let shift = 0
  for (const e of events) {
    if (e.type === "on") {
      const pitch = e.pitch + (patch.drums ? 0 : shift)
      if (pitch < 0 || pitch > 127) continue
      const id = `${patch.msb}:${patch.lsb}:${patch.program}:${pitch}`
      let key = keys.get(id)
      if (!key) keys.set(id, (key = { patch, pitch, velocities: new Set() }))
      key.velocities.add(e.velocity)
    } else if (e.type === "event") {
      const ev = e.event
      if (ev[1] === "program") patch = { ...start, msb, lsb, program: ev[2] }
      if (ev[1] !== "cc") continue
      const [, , cc, value] = ev
      if (cc === 0) msb = shiftBank(value, offset)
      else if (cc === 32) lsb = value
      else if (cc === 101) rpn = [value, rpn[1]]
      else if (cc === 100) rpn = [rpn[0], value]
      else if (cc === 98 || cc === 99 || cc === 121) rpn = [127, 127]
      else if (cc === 6 && rpn[0] === 0 && rpn[1] === 2) shift = value - 64
    }
  }
  return [...keys.values()]
}

export class Preloader {
  private readonly core: SpessaCore
  private readonly sequencer: Sequencer
  private settle: () => void = () => undefined
  /** Fertige Klänge: Instrument, Taste und Anschlag */
  private ready = new Set<string>()
  /** Fertige Spuren, damit ein Zug am Lautstärke-Regler nicht 15.000 Noten durchsucht */
  private tracks = new WeakMap<readonly FlatEvent[], string>()

  /** Der Sequenzer spielt nie, er entpackt nur beim Laden eines Songs dessen Klänge. */
  constructor(lib: SpessaLib, core: SpessaCore, synth: Synth) {
    this.core = core
    this.sequencer = new lib.Sequencer(synth)
    // Sonst setzt jedes Laden den ganzen Synth zurück: Alle Töne brächen ab, alle Kanäle verlören ihr Instrument
    this.sequencer.externalMIDIPlayback = true
    // Scheitert es, spielt der Song trotzdem: Der Klang wird dann wie sonst beim ersten Anschlag entpackt
    for (const name of ["songChange", "midiError"] as const) {
      this.sequencer.eventHandler.addEvent(name, "preload", () => this.settle())
    }
  }

  /** Nach einer Änderung an den Klangbänken: Dieselbe Banknummer kann jetzt etwas anderes meinen. */
  forget(): void {
    this.ready.clear()
    this.tracks = new WeakMap()
  }

  /** `busy`: Es klingt gerade etwas. `stale`: Es gibt einen neueren Stand, dann bricht es ab und gibt `false` zurück. */
  async load(events: readonly FlatEvent[], patch: Patch, offset: number, busy: () => boolean, stale: () => boolean): Promise<boolean> {
    const track = JSON.stringify([patch, offset])
    if (this.tracks.get(events) === track) return true
    const missing = keysOf(events, patch, offset)
      .map((k) => ({ ...k, velocities: new Set([...k.velocities].filter((v) => !this.ready.has(id(k, v)))) }))
      .filter((k) => k.velocities.size > 0)
    for (let i = 0; i < missing.length;) {
      if (stale()) return false
      const slow = busy()
      const keys = missing.slice(i, i + (slow ? 1 : IDLE_KEYS))
      await this.send(keys)
      for (const k of keys) for (const v of k.velocities) this.ready.add(id(k, v))
      i += keys.length
      if (slow) await new Promise((r) => setTimeout(r, BUSY_PAUSE_MS))
    }
    this.tracks.set(events, track)
    return true
  }

  private send(keys: readonly Key[]): Promise<void> {
    const midi = new this.core.MIDIBuilder({ timeDivision: 480, initialTempo: 120, format: 0, name: "" })
    let tick = 0
    const add = (status: number, data: number[]) => midi.addEvent(tick++, 0, status as Status, data)
    for (const { patch, pitch, velocities } of keys) {
      const channel = patch.drums ? DRUM_CHANNEL : 0
      add(CC | channel, [0, patch.msb])
      add(CC | channel, [32, patch.lsb])
      add(PROGRAM | channel, [patch.program])
      for (const velocity of velocities) add(NOTE_ON | channel, [pitch, velocity])
    }
    midi.flush()
    const done = new Promise<void>((r) => { this.settle = r })
    // Der Builder selbst enthält einen TextEncoder und lässt sich nicht an den Worklet schicken
    this.sequencer.loadNewSongList([this.core.BasicMIDI.copyFrom(midi)])
    return done
  }
}

function id({ patch, pitch }: Key, velocity: number): string {
  return `${patch.msb}:${patch.lsb}:${patch.program}:${patch.drums}:${pitch}:${velocity}`
}
