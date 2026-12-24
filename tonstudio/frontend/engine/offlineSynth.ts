// Synthesizer im Render: Alles, auch Instrument und Schlagzeug, steht in einer MIDI-Folge, siehe offline.ts.
import type { FlatEvent } from "../core/flatten"
import type { MidiEvent } from "../types"
import { freeOffset, patchOf, shiftBank } from "./banks"
import { EngineError } from "./errors"
import type { SpessaCore, SpessaLib } from "./library"
import type { RenderRange } from "./offline"
import type { EngineTrack, LoadBank } from "./types"

export type Synth = InstanceType<SpessaLib["WorkletSynthesizer"]>
type Midi = InstanceType<SpessaCore["BasicMIDI"]>
type Status = Parameters<InstanceType<SpessaCore["MIDIBuilder"]>["addEvent"]>[2]

/** Feste Zeitbasis der MIDI-Folge. Die Tempi stecken schon in den Sekunden: 24.000 Ticks je Viertel bei 120 BPM. */
const TICKS_PER_S = 48_000
const MIDI_OPTIONS = { timeDivision: TICKS_PER_S / 2, initialTempo: 120, format: 0, name: "Tonstudio" } as const
const [NOTE_OFF, NOTE_ON, CC, PROGRAM, PRESSURE, BEND] = [0x80, 0x90, 0xb0, 0xc0, 0xd0, 0xe0]
const UNUSED_CC = 119

/** Ein Kanal einer Instanz mit allem, was darauf passiert */
export interface Lane {
  track: EngineTrack
  channel: number
  offset: number
  events: FlatEvent[]
}

interface Bank {
  bankOffset: number
  soundBankBuffer: ArrayBuffer
}

export async function loadBanks(tracks: readonly EngineTrack[], load: LoadBank): Promise<Map<string, Bank>> {
  const banks = new Map<string, Bank>()
  for (const { soundfont } of tracks) {
    if (banks.has(soundfont)) continue
    const bankOffset = freeOffset(soundfont, [...banks.values()].map((b) => b.bankOffset))
    if (bankOffset === null) throw new EngineError("soundfont_unavailable")
    try {
      // Kopie, weil der Worklet den Puffer übernimmt und er danach leer ist
      banks.set(soundfont, { bankOffset, soundBankBuffer: (await load(soundfont)).slice(0) })
    } catch (e) {
      throw e instanceof EngineError ? e : new EngineError("soundfont_unavailable", e)
    }
  }
  return banks
}

export async function start(synth: Synth, midiSequence: Midi, soundBankList: Bank[]): Promise<void> {
  // Kaputte Klangbänke meldet die Bibliothek nur als Ereignis und rendert dann Stille.
  let broken: unknown = null
  synth.eventHandler.addEvent("soundBankError", "offline", (e) => { broken = e })
  await synth.startOfflineRender({
    midiSequence,
    soundBankList,
    snapshot: undefined,
    loopCount: 0,
    // Sonst fehlt die Pause vor der ersten Note
    sequencerOptions: { skipToFirstNoteOn: false },
  })
  if (broken) throw new EngineError("soundfont_unavailable", broken)
}

export function sequence(core: SpessaCore, lanes: readonly Lane[], { from, to }: RenderRange): Midi {
  const midi = new core.MIDIBuilder(MIDI_OPTIONS)
  const add = (tick: number, status: number, data: number[]) => midi.addEvent(tick, 0, status as Status, data)
  for (const { track, channel, offset } of lanes) {
    const patch = patchOf(track, offset)
    midi.systemExclusive(0, 0, rhythmPart(channel, patch.drums))
    add(0, CC | channel, [0, patch.msb])
    add(0, CC | channel, [32, patch.lsb])
    add(0, PROGRAM | channel, [patch.program])
  }
  for (const { channel, offset, events } of lanes) {
    for (const e of events) {
      if (e.time >= to) break
      const tick = Math.round((e.time - from) * TICKS_PER_S)
      if (e.type === "on") add(tick, NOTE_ON | channel, [e.pitch, e.velocity])
      else if (e.type === "off") add(tick, NOTE_OFF | channel, [e.pitch, 64])
      else if (e.type === "event") {
        const [status, data] = message(e.event, offset)
        add(tick, status | channel, data)
      }
    }
  }
  // Nach dem letzten Ereignis schaltet die Bibliothek alle Töne ab. Eines hinter dem Ende hält den Ausklang offen.
  add(Math.ceil((to - from + 1) * TICKS_PER_S), CC | lanes[0].channel, [UNUSED_CC, 0])
  // Sortiert stabil nach Tick, Gleichzeitiges bleibt in der Reihenfolge von `flattenSong`
  midi.flush()
  // Der Builder selbst enthält einen TextEncoder und lässt sich nicht an den Worklet schicken
  return core.BasicMIDI.copyFrom(midi)
}

function message(ev: MidiEvent, bankOffset: number): [status: number, data: number[]] {
  switch (ev[1]) {
    case "cc":
      return [CC, [ev[2], ev[2] === 0 ? shiftBank(ev[3], bankOffset) : ev[3]]]
    case "bend":
      return [BEND, [ev[2] & 127, ev[2] >> 7]]
    case "program":
      return [PROGRAM, [ev[2]]]
    case "pressure":
      return [PRESSURE, [ev[2]]]
  }
}

/**
 * GS-Nachricht „Use for Rhythm Part“: macht jeden Kanal zum Schlagzeug, oder Kanal 10 zur Melodie. Ersetzt `setDrums`.
 * Der `snapshot` von `startOfflineRender` taugt dafür nicht: Das Laden der Folge setzt danach alle Kanäle zurück.
 */
function rhythmPart(channel: number, drums: boolean): number[] {
  const part = channel === 9 ? 0 : channel < 9 ? channel + 1 : channel
  const body = [0x40, 0x10 | part, 0x15, drums ? 1 : 0]
  const checksum = (128 - (body.reduce((a, b) => a + b, 0) % 128)) % 128
  return [0x41, 0x10, 0x42, 0x12, ...body, checksum, 0xf7]
}
