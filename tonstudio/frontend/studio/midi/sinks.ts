// An welches Gerät und welchen Kanal eine Spur sendet, und welche Geräte die Clock bekommen. Wie sources.ts merkt sich
// das der Browser, im Song steht es nicht: An einem anderen Rechner hängen andere Geräte.
import { create } from "zustand"
import { recall, remember } from "../memory"
import { useStudio } from "../store"
import type { MidiDevice } from "./access"
import { chosenDevice } from "./sources"

type Named = Pick<MidiDevice, "id" | "name">
export interface Sink {
  /** `null`: Die Spur sendet nicht. Der Name steht dabei, damit ein abgestecktes Gerät noch einen hat. */
  device: Named | null
  /** 1–16 */
  channel: number
  /** Klang im Studio stumm, solange das Gerät da ist */
  silent: boolean
  /** Instrument der Spur und Instrumentwechsel mitsenden. Aus: Am Gerät bleibt der Klang, der dort eingestellt ist. */
  program: boolean
}

/** So sendet eine Spur ohne eigene Auswahl: gar nicht. */
export const NOWHERE: Sink = { device: null, channel: 1, silent: false, program: true }

type Sinks = Readonly<Record<string, Sink>>
interface SinkState {
  sinks: Sinks
  /** Geräte mit Clock, gilt für alle Songs */
  clocks: readonly Named[]
}

const readDevice = (value: unknown): Named | null => {
  const { id, name } = (value ?? {}) as Partial<Record<keyof Named, unknown>>
  return typeof id === "string" && typeof name === "string" ? { id, name } : null
}
const isChannel = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 16

function readSink(value: unknown): Sink | null {
  const { device, channel, silent, program } = (value ?? {}) as Record<string, unknown>
  const known = readDevice(device)
  return isChannel(channel) && (known || device === null) ? { device: known, channel, silent: silent === true, program: program !== false } : null
}

function parse<T>(text: string, read: (value: unknown) => T, empty: T): T {
  try {
    return read(JSON.parse(text))
  } catch {
    return empty
  }
}

/** Gemerkter Text → Auswahl. Unlesbares entfällt. */
export const parseSinks = (text: string): Sinks => parse<Sinks>(text, (all) =>
  Object.fromEntries(Object.entries(all as object).map(([id, value]) => [id, readSink(value)]).filter(([, sink]) => sink !== null)), {})
export const parseClocks = (text: string): Named[] => parse<Named[]>(text, (all) => (all as unknown[]).flatMap((d) => readDevice(d) ?? []), [])

export const useSinks = create<SinkState>()(() => ({ sinks: {}, clocks: parseClocks(recall("midi-clock")) }))
export const sinkOf = (trackId: string): Sink => useSinks.getState().sinks[trackId] ?? NOWHERE

export function chooseSink(trackId: string, change: Partial<Sink>): void {
  const { song } = useStudio.getState()
  const track = song?.tracks.find((t) => t.id === trackId)
  if (!song || track?.kind !== "midi") return
  // Schlagzeug liegt bei General MIDI auf Kanal 10.
  const first = track.instrument.drums ? { ...NOWHERE, channel: 10 } : NOWHERE
  const next = { ...(useSinks.getState().sinks[trackId] ?? first), ...change }
  if (!isChannel(next.channel)) return
  const sink: Sink = { device: readDevice(next.device), channel: next.channel, silent: next.silent, program: next.program }
  const known = new Set(song.tracks.map((t) => t.id))
  const kept = Object.entries(useSinks.getState().sinks).filter(([id]) => id !== trackId && known.has(id))
  const sinks = Object.fromEntries([...kept, [trackId, sink]])
  useSinks.setState({ sinks })
  remember(`midi-out-${song.id}`, JSON.stringify(sinks))
}

/** Bekommt dieses Gerät die Clock? */
export const hasClock = (device: Named, clocks = useSinks.getState().clocks): boolean =>
  clocks.some((c) => chosenDevice({ device: c }, [device]) !== undefined)

export function setClock(device: Named, on: boolean): void {
  const others = useSinks.getState().clocks.filter((c) => chosenDevice({ device: c }, [device]) === undefined)
  const clocks = on ? [...others, { id: device.id, name: device.name }] : others
  useSinks.setState({ clocks })
  remember("midi-clock", JSON.stringify(clocks))
}

const load = (songId: string | undefined): void => useSinks.setState({ sinks: songId ? parseSinks(recall(`midi-out-${songId}`)) : {} })
load(useStudio.getState().song?.id)
useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id !== before?.id) load(song?.id)
})
