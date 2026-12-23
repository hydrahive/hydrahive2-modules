// Auf welches Gerät und welchen Kanal eine Spur hört. Das merkt sich der Browser je Song, im Song steht es nicht:
// An einem anderen Rechner hängen andere Geräte.
import { create } from "zustand"
import { recall, remember } from "../memory"
import { useStudio } from "../store"
import type { MidiDevice } from "./access"
import { hears } from "./messages"

export interface Source {
  /** `null`: alle Geräte. Der Name steht dabei, damit ein abgestecktes Gerät noch einen hat. */
  device: Pick<MidiDevice, "id" | "name"> | null
  /** 1–16, 0 = alle */
  channel: number
}

/** So hört eine Spur ohne eigene Auswahl. */
export const EVERYTHING: Source = { device: null, channel: 0 }

type Sources = Readonly<Record<string, Source>>
export const useSources = create<{ sources: Sources }>()(() => ({ sources: {} }))
export const sourceOf = (trackId: string): Source => useSources.getState().sources[trackId] ?? EVERYTHING

const isChannel = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 16

function readSource(value: unknown): Source | null {
  const { device, channel } = (value ?? {}) as { device?: { id?: unknown; name?: unknown } | null; channel?: unknown }
  if (!isChannel(channel)) return null
  if (device === null) return { device, channel }
  return typeof device?.id === "string" && typeof device.name === "string" ? { device: { id: device.id, name: device.name }, channel } : null
}

/** Gemerkter Text → Auswahl. Unlesbares entfällt. */
export function parseSources(text: string): Sources {
  try {
    const all = Object.entries(JSON.parse(text || "{}") as object).map(([id, value]) => [id, readSource(value)] as const)
    return Object.fromEntries(all.filter(([, source]) => source !== null)) as Sources
  } catch {
    return {}
  }
}

export function chooseSource(trackId: string, change: Partial<Source>): void {
  const { song } = useStudio.getState()
  const next = { ...sourceOf(trackId), ...change }
  if (!song?.tracks.some((t) => t.id === trackId) || !isChannel(next.channel)) return
  const device = next.device && { id: next.device.id, name: next.device.name }
  const known = new Set(song.tracks.map((t) => t.id))
  const kept = Object.entries(useSources.getState().sources).filter(([id]) => id !== trackId && known.has(id))
  const sources = Object.fromEntries([...kept, [trackId, { device, channel: next.channel }]])
  useSources.setState({ sources })
  remember(`midi-in-${song.id}`, JSON.stringify(sources))
}

/**
 * Das gewählte Gerät, solange es angesteckt ist. Manche Browser vergeben beim Anstecken eine neue ID, dann zählt der
 * Name, aber nur, wenn er eindeutig ist.
 */
export function chosenDevice<D extends Pick<MidiDevice, "id" | "name">>({ device }: Pick<Source, "device">, devices: readonly D[]): D | undefined {
  if (!device) return undefined
  const same = devices.filter((d) => d.name === device.name && d.name !== "")
  return devices.find((d) => d.id === device.id) ?? (same.length === 1 ? same[0] : undefined)
}

export const accepts = (source: Source, deviceId: string, channel: number, devices: readonly MidiDevice[]): boolean =>
  hears(source.channel, channel) && (source.device === null || chosenDevice(source, devices)?.id === deviceId)

function load(songId: string | undefined): void {
  useSources.setState({ sources: songId ? parseSources(recall(`midi-in-${songId}`)) : {} })
}
load(useStudio.getState().song?.id)
useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id !== before?.id) load(song?.id)
})
