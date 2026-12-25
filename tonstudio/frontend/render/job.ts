// Auftrag des Render-Programms: Format und Grenzen. Song und Vorschlag hat der Server schon geprüft, hier zählt nur, woran der
// Render sonst mitten in der Arbeit scheiterte. Was davon zu hören ist und was dafür fehlt, klärt plan.ts.
import { MAX_TICK } from "../edit/limits"
import type { Loop } from "../engine/timeline"
import type { Song } from "../types"
import { invalid, list, object, text, whole } from "./fields"
import { readProposal, type AudibleProposal } from "./jobProposal"
import { RenderError } from "./renderError"

export const MAX_JOB_BYTES = 32 * 1024 * 1024
const RATES = [44100, 48000]

/** Entpackter Klang in einer offenen Datei: f32le, verschränkt, schon in der Abtastrate des Auftrags */
export interface SoundFile {
  fd: number
  frames: number
  channels: number
}
export interface Job {
  song: Song
  proposal: AudibleProposal | null
  /** Ticks, `null`: der ganze Song mit Ausklang */
  range: Loop | null
  sampleRate: number
  /** Offene Datei für das Ergebnis */
  output: number
  /** Kennung → offene Datei */
  banks: ReadonlyMap<string, number>
  /** source_rel → Klang */
  sounds: ReadonlyMap<string, SoundFile>
  /** Volle Pfade. Andere Dateien öffnet das Programm nicht selbst. */
  worklets: { synth: string; dynamics: string; stretch: string }
}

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
  const job = object(raw, "job"), worklets = object(job.worklets, "worklets")
  // Fremde Schlüssel erscheinen nie in einer Meldung, deshalb nur ihre Nummer
  const banks = new Map(Object.entries(object(job.banks, "banks")).map(([id, fd], i) => [id, file(fd, `banks[${i}]`)]))
  const sounds = new Map(Object.entries(object(job.sounds, "sounds")).map(([id, v], i) => [id, readSound(v, `sounds[${i}]`)]))
  const output = file(job.output, "output")
  if ([...banks.values(), ...[...sounds.values()].map((s) => s.fd)].includes(output)) invalid("output")
  return {
    song: readSong(job.song), proposal: readProposal(job.proposal ?? null), range: readRange(job.range), output, banks, sounds,
    sampleRate: RATES.includes(job.sampleRate as number) ? job.sampleRate as number : invalid("sampleRate"),
    worklets: { synth: path(worklets.synth, "worklets.synth"), dynamics: path(worklets.dynamics, "worklets.dynamics"), stretch: path(worklets.stretch, "worklets.stretch") },
  }
}

function readRange(v: unknown): Loop | null {
  if (v === "song") return null
  const range = object(v, "range"), from = whole(range.from_tick, "range.from_tick", 0, MAX_TICK)
  return { from, to: whole(range.to_tick, "range.to_tick", from + 1, MAX_TICK) }
}

function readSound(v: unknown, at: string): SoundFile {
  const sound = object(v, at)
  return { fd: file(sound.fd, `${at}.fd`), frames: whole(sound.frames, `${at}.frames`, 1, 2 ** 28), channels: whole(sound.channels, `${at}.channels`, 1, 2) }
}

function readSong(v: unknown): Song {
  const song = object(v, "song")
  if (song.format !== "hydrahive.song" || song.format_version !== 2) invalid("song.format")
  if (list(song.tempo_map, "song.tempo_map").length === 0) invalid("song.tempo_map")
  object(song.patterns, "song.patterns")
  object(song.master, "song.master")
  list(song.sections, "song.sections")
  list(song.tracks, "song.tracks").forEach((t, i) => {
    const at = `song.tracks[${i}]`, track = object(t, at)
    text(track.id, `${at}.id`)
    if (track.kind === "audio") return list(track.clips, `${at}.clips`).forEach((c, n) => text(object(c, `${at}.clips[${n}]`).source_rel, `${at}.clips[${n}].source_rel`))
    if (track.kind !== "midi") invalid(`${at}.kind`)
    text(object(track.instrument, `${at}.instrument`).soundfont, `${at}.instrument.soundfont`)
    list(track.parts, `${at}.parts`)
    for (const [pitch, pad] of Object.entries(object(track.pads ?? {}, `${at}.pads`))) {
      if (!/^\d{1,3}$/.test(pitch)) invalid(`${at}.pads`)
      text(object(pad, `${at}.pads[${pitch}]`).source_rel, `${at}.pads[${pitch}].source_rel`)
    }
  })
  return song as unknown as Song
}
