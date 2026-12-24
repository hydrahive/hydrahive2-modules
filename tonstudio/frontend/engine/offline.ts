// Rendert einen Song ohne Wiedergabe, mit demselben Ablauf, denselben Kanälen, Kanalzügen, Gruppen und Summe wie live.
// Im OfflineAudioContext kommen Nachrichten an den Worklet nicht zuverlässig an. Alles, auch Instrument und Schlagzeug,
// steht deshalb in der MIDI-Folge, und je Instanz gibt es genau einen Aufruf: `startOfflineRender`.
import { eventsFrom } from "../core/chase"
import { flattenSong, type FlatEvent } from "../core/flatten"
import { tempoClock } from "../core/time"
import type { MidiEvent, Song } from "../types"
import { freeOffset, patchOf, shiftBank } from "./banks"
import { Buses, mixOf } from "./buses"
import { assignChannels } from "./channelMap"
import { ClipTracks } from "./clipTracks"
import { EngineError } from "./errors"
import { addWorklet, loadLibrary, type SpessaCore, type SpessaLib } from "./library"
import { planClips } from "./offlineClips"
import { planCurves } from "./offlineCurves"
import { planDucks } from "./offlineDucks"
import { planPads } from "./offlinePads"
import { PadPlayer } from "./padPlayer"
import { keepPads, type SampleStore } from "./samples"
import { inOwnFrame, ownCopy, unlessAborted } from "./offlineFrame"
import { planTempo, quarterAt } from "./returns"
import { songTracks } from "./songTracks"
import { Strip } from "./strip"
import type { EngineTrack, LoadBank } from "./types"

type Synth = InstanceType<SpessaLib["WorkletSynthesizer"]>
type Midi = InstanceType<SpessaCore["BasicMIDI"]>
type Status = Parameters<InstanceType<SpessaCore["MIDIBuilder"]>["addEvent"]>[2]

/** Feste Zeitbasis der MIDI-Folge. Die Tempi stecken schon in den Sekunden: 24.000 Ticks je Viertel bei 120 BPM. */
const TICKS_PER_S = 48_000
const MIDI_OPTIONS = { timeDivision: TICKS_PER_S / 2, initialTempo: 120, format: 0, name: "Tonstudio" } as const
const [NOTE_OFF, NOTE_ON, CC, PROGRAM, PRESSURE, BEND] = [0x80, 0x90, 0xb0, 0xc0, 0xd0, 0xe0]
const UNUSED_CC = 119

export interface RenderRange {
  /** Sekunden ab Songanfang. Der Ausklang nach `to` wird abgeschnitten, wer ihn will, setzt `to` später (Hall und Echo: `tailSeconds`). */
  from: number
  to: number
  sampleRate: number
  /** Songende in Sekunden, wenn `to` dahinter liegt: Lange Samples blenden dann aus wie beim Abspielen. */
  end?: number
}

/** Ein Kanal einer Instanz mit allem, was darauf passiert */
interface Lane {
  track: EngineTrack
  channel: number
  offset: number
  events: FlatEvent[]
}

const PROGRESS_MS = 200

/**
 * Anders als live gibt es keinen Ersatzklang: Fehlt eine Klangbank, bricht das Rendern ab. Fehlt ein eigenes Sample, klingt
 * wie live die Klangbank, und ein Audio-Clip ohne Datei bleibt still. Wer das nicht will, fragt vorher `samples.missing`.
 * `signal` bricht ab: Das Versprechen scheitert sofort, das Rechnen endet mit dem eigenen Fenster.
 */
export const renderOffline = (song: Song, range: RenderRange, loadBank: LoadBank, progress?: (share: number) => void, samples?: SampleStore, signal?: AbortSignal): Promise<AudioBuffer> =>
  inOwnFrame((realm) => render(realm, song, range, loadBank, progress, samples, signal))

async function render(
  realm: Window & typeof globalThis, written: Song, range: RenderRange, loadBank: LoadBank, progress?: (share: number) => void, samples?: SampleStore, signal?: AbortSignal,
): Promise<AudioBuffer> {
  await samples?.load(written)
  const song = samples ? samples.playable(written) : keepPads(written, () => false)
  const events = new Map(flattenSong(song).map((t) => [t.trackId, eventsFrom(t, range.from)]))
  const tracks = songTracks(song)
  const slots = assignChannels(tracks)
  const length = Math.max(1, Math.round((range.to - range.from) * range.sampleRate))
  signal?.throwIfAborted()
  const ctx = new realm.OfflineAudioContext({ numberOfChannels: 2, sampleRate: range.sampleRate, length })
  await addWorklet(ctx)
  const { lib, core } = await loadLibrary()

  const buses = new Buses(ctx, ctx.destination, mixOf(song), quarterAt(song.tempo_map, Math.floor(tempoClock(song.tempo_map).toTicks(range.from) + 1e-3)))
  const synths: Synth[] = []
  const strips = new Map<string, Strip>()
  const clips = new ClipTracks(ctx, (group) => buses.input(group), buses.send)
  const timer = progress && setInterval(() => progress(Math.min(1, (ctx.currentTime * range.sampleRate) / length)), PROGRESS_MS)
  try {
    for (const instance of new Set([...slots.values()].map((s) => s.instance))) {
      const group = tracks.filter((t) => slots.get(t.id)!.instance === instance)
      const banks = await loadBanks(group, loadBank)
      const synth = new lib.WorkletSynthesizer(ctx, {
        eventsEnabled: false, audioNodeCreators: { worklet: (context, name, options) => new realm.AudioWorkletNode(context, name, options) },
      })
      synths.push(synth)
      const lanes = group.map((track): Lane => {
        const { channel } = slots.get(track.id)!
        const strip = new Strip(ctx, buses.input(track.group), { gainDb: track.gainDb, pan: track.pan, audible: !track.mute, effects: track.effects })
        strip.send(track.sends, buses.send, true, buses.gainDb(track.group))
        synth.connectChannel(strip.input, channel)
        strips.set(track.id, strip)
        return { track, channel, offset: banks.get(track.soundfont)!.bankOffset, events: events.get(track.id) ?? [] }
      })
      await start(synth, sequence(core, lanes, range), [...banks.values()])
    }
    planTempo(buses, song.tempo_map, range.from, length / range.sampleRate)
    // Zuerst die Audiospuren: Seitenketten und Kurven brauchen ihre Kanalzüge.
    planClips(ctx, clips, song, (source) => samples?.get(source), range.from, length / range.sampleRate)
    planDucks(ctx, song, events, ({ kind, id }) => (kind === "group" ? buses.duck(id) : strips.get(id)?.duck ?? clips.duck(id)), (id) => clips.tap(id), { from: range.from, length: length / range.sampleRate })
    planCurves(ctx, song, (owner) => (owner.kind === "track" ? strips.get(owner.id) ?? clips.strip(owner.id) : buses.strip(owner.kind === "group" ? owner.id : undefined)), range.from, length / range.sampleRate)
    const pads = new PadPlayer(ctx, (id) => strips.get(id)?.input ?? null, (source) => samples?.get(source))
    pads.setSong(song)
    planPads(ctx, pads, events, range.from, length / range.sampleRate, range.end)
    return ownCopy(await unlessAborted(ctx.startRendering(), signal))
  } finally {
    clearInterval(timer)
    for (const synth of synths) synth.destroy()
  }
}

interface Bank {
  bankOffset: number
  soundBankBuffer: ArrayBuffer
}

async function loadBanks(tracks: readonly EngineTrack[], load: LoadBank): Promise<Map<string, Bank>> {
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

async function start(synth: Synth, midiSequence: Midi, soundBankList: Bank[]): Promise<void> {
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

function sequence(core: SpessaCore, lanes: readonly Lane[], { from, to }: RenderRange): Midi {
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
