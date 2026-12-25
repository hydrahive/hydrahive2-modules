// Auftrag des Render-Programms: Format, Grenzen und Prüfung. Den Song selbst hat der Server schon geprüft, hier zählt nur, woran
// der Render sonst mitten in der Arbeit scheiterte. Was fehlt, wird gemeldet und nie still weggelassen.
import type { RenderRange } from "../engine/offline"
import type { Song } from "../types"
import { RenderError } from "./renderError"

export const MAX_JOB_BYTES = 32 * 1024 * 1024
/** Ein längeres Stück bräuchte über ein Gigabyte Speicher. */
export const MAX_RENDER_S = 900
const RATES = [44100, 48000]

/** Entpackter Klang in einer offenen Datei: f32le, verschränkt, schon in der Abtastrate des Auftrags */
export interface SoundFile {
  fd: number
  frames: number
  channels: number
}
export interface Job {
  song: Song
  range: RenderRange
  /** Offene Datei für das Ergebnis */
  output: number
  /** Kennung → offene Datei */
  banks: ReadonlyMap<string, number>
  /** source_rel → Klang */
  sounds: ReadonlyMap<string, SoundFile>
  /** Volle Pfade. Andere Dateien öffnet das Programm nicht selbst. */
  worklets: { synth: string; dynamics: string; stretch: string }
}

type Loose = Record<string, unknown>
function invalid(at: string): never {
  throw new RenderError("job_invalid", at)
}
function object(v: unknown, at: string): Loose {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v as Loose : invalid(at)
}
const list = (v: unknown, at: string): unknown[] => (Array.isArray(v) ? v : invalid(at))
const text = (v: unknown, at: string): string => (typeof v === "string" && v !== "" ? v : invalid(at))
const number = (v: unknown, at: string, min: number, max: number): number => (typeof v === "number" && v >= min && v <= max ? v : invalid(at))
const whole = (v: unknown, at: string, min: number, max: number): number => (Number.isInteger(v) ? number(v, at, min, max) : invalid(at))
/** 0 bis 2 sind Auftrag, Antwort und Fehlerausgabe. */
const file = (v: unknown, at: string): number => whole(v, at, 3, 65535)
const path = (v: unknown, at: string): string => (text(v, at).startsWith("/") ? v as string : invalid(at))

export function parseJob(source: string): Job {
  let raw: unknown
  try {
    raw = JSON.parse(source)
  } catch {
    // Ohne Grund: Die Meldung von JSON.parse zitiert den Text.
    throw new RenderError("job_invalid")
  }
  const job = object(raw, "job"), song = readSong(job.song), range = readRange(job), worklets = object(job.worklets, "worklets")
  // Fremde Schlüssel erscheinen nie in einer Meldung, deshalb nur ihre Nummer
  const banks = new Map(Object.entries(object(job.banks, "banks")).map(([id, fd], i) => [id, file(fd, `banks[${i}]`)]))
  const sounds = new Map(Object.entries(object(job.sounds, "sounds")).map(([id, v], i) => [id, readSound(v, `sounds[${i}]`)]))
  const output = file(job.output, "output")
  if ([...banks.values(), ...[...sounds.values()].map((s) => s.fd)].includes(output)) invalid("output")
  const paths = { synth: path(worklets.synth, "worklets.synth"), dynamics: path(worklets.dynamics, "worklets.dynamics"), stretch: path(worklets.stretch, "worklets.stretch") }
  const found: Job = { song, range, output, banks, sounds, worklets: paths }
  for (const { at, kind, id } of needs(song)) {
    if (kind === "bank" && !banks.has(id)) throw new RenderError("bank_missing", at)
    if (kind === "sound" && !sounds.has(id)) throw new RenderError("sound_missing", at)
  }
  return found
}

function readRange(job: Loose): RenderRange {
  const from = number(job.from, "from", 0, 86400), to = number(job.to, "to", 0, 90000)
  if (to <= from) invalid("to")
  if (to - from > MAX_RENDER_S) throw new RenderError("too_long", "to")
  const sampleRate = RATES.includes(job.sampleRate as number) ? job.sampleRate as number : invalid("sampleRate")
  return { from, to, sampleRate, ...(job.end !== undefined && job.end !== null && { end: number(job.end, "end", 0, 90000) }) }
}

function readSound(v: unknown, at: string): SoundFile {
  const sound = object(v, at)
  return { fd: file(sound.fd, `${at}.fd`), frames: whole(sound.frames, `${at}.frames`, 1, 2 ** 28), channels: whole(sound.channels, `${at}.channels`, 1, 2) }
}

/** Loops auf Launchpad-Plätzen stehen nicht im Render, sie fallen hier weg. Sonst verlangte er ihre Dateien. */
function readSong(v: unknown): Song {
  const song = object(v, "song")
  if (song.format !== "hydrahive.song" || song.format_version !== 2) invalid("song.format")
  if (list(song.tempo_map, "song.tempo_map").length === 0) invalid("song.tempo_map")
  object(song.patterns, "song.patterns")
  object(song.master, "song.master")
  const tracks = list(song.tracks, "song.tracks").map((t, i) => {
    const at = `song.tracks[${i}]`, { slots, ...track } = object(t, at)
    if (track.kind === "midi") {
      text(object(track.instrument, `${at}.instrument`).soundfont, `${at}.instrument.soundfont`)
      list(track.parts, `${at}.parts`)
      for (const [pitch, pad] of Object.entries(object(track.pads ?? {}, `${at}.pads`))) {
        if (!/^\d{1,3}$/.test(pitch)) invalid(`${at}.pads`)
        text(object(pad, `${at}.pads[${pitch}]`).source_rel, `${at}.pads[${pitch}].source_rel`)
      }
      return { ...track, ...(slots !== undefined && { slots }) }
    }
    if (track.kind !== "audio") invalid(`${at}.kind`)
    list(track.clips, `${at}.clips`).forEach((c, n) => text(object(c, `${at}.clips[${n}]`).source_rel, `${at}.clips[${n}].source_rel`))
    return track
  })
  return { ...song, tracks } as unknown as Song
}

/** Klangbänke und Klänge, ohne die der Song anders klänge, mit ihrer Stelle im Auftrag */
export function needs({ tracks }: Song): { at: string; kind: "bank" | "sound"; id: string }[] {
  return tracks.flatMap((t, i) => {
    const at = `song.tracks[${i}]`
    if (t.kind === "audio") return t.clips.map((c, n) => ({ at: `${at}.clips[${n}]`, kind: "sound" as const, id: c.source_rel }))
    const pads = Object.entries(t.pads ?? {}).flatMap(([pitch, pad]) => (pad ? [{ at: `${at}.pads[${pitch}]`, kind: "sound" as const, id: pad.source_rel }] : []))
    return [{ at: `${at}.instrument`, kind: "bank" as const, id: t.instrument.soundfont }, ...pads]
  })
}
