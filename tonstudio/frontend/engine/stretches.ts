// Gedehnte Klänge für Audio-Clips mit eigenem Tempo. Jeder wird einmal im Voraus gerechnet und gemerkt, für Wiedergabe und Render
// derselbe. Teile, die in der Datei aneinanderstoßen, teilen sich einen Klang: Kürzen und Teilen rechnet nichts neu, Schnitte bleiben nahtlos.
import { tempoOf } from "../edit/clipTime"
import type { Clip, Song } from "../types"
import { EngineError } from "./errors"
import type { StretchedSound } from "./loopPieces"

/** Dehnt den Ausschnitt `from` bis `to` (Sekunden). Das Ergebnis dauert (to - from) / tempo und beginnt genau bei `from`. */
export type Stretch = (sound: AudioBuffer, from: number, to: number, tempo: number) => Promise<AudioBuffer>
/** Vorrat ohne Dehnen, etwa in Tests: Der Clip bleibt still, und das wird gemeldet. */
export const noStretch: Stretch = async () => { throw new EngineError("stretch_unavailable") }

/** Was am Stück gebraucht wird */
interface Run {
  source: string
  tempo: number
  from: number
  to: number
}
type Entry = Run & { job: Promise<void>; sound?: StretchedSound; error?: unknown }
/** Der Vorrat an Dateien: entpackter Klang und freie Bytes */
export interface Files {
  get: (source: string) => AudioBuffer | undefined
  room: () => number
}
const TINY = 1e-6

const covers = (e: Run, r: Run) => e.source === r.source && e.tempo === r.tempo && e.from <= r.from + TINY && e.to >= r.to - TINY
const stretchedClips = (song: Song): Clip[] => song.tracks.flatMap((t) => (t.kind === "audio" ? t.clips.filter((c) => tempoOf(c) !== 1) : []))

export class Stretches {
  private readonly entries = new Set<Entry>()
  private readonly files: Files
  private readonly stretch: Stretch
  private working: Promise<unknown> = Promise.resolve()

  constructor(files: Files, stretch: Stretch) {
    this.files = files
    this.stretch = stretch
  }

  /** Übernimmt fertige Klänge, die der Song braucht, ohne sie zu verdoppeln. */
  adopt(from: Stretches, song: Song): void {
    for (const e of from.used(song)) if (e.sound) this.entries.add(e)
  }

  /** Klang je Clip. Wird sein Stück gerade länger gerechnet, spielt so lange der alte weiter. */
  of(song: Song): (clip: Clip) => StretchedSound | undefined {
    const runs = this.runs(song)
    return (clip) => {
      const own = this.reach(clip)
      const run = own && runs.find((r) => covers(r, own))
      return run && (this.ready(run) ?? this.ready(own))?.sound
    }
  }

  settled(song: Song): boolean {
    return this.runs(song).every((r) => { const e = this.find(r); return e !== undefined && (e.sound ?? e.error) !== undefined })
  }

  /** Rechnet, was fehlt. Die Dateien müssen da sein, fehlende meldet schon `SampleStore`. Liefert den ersten Fehler. */
  async load(song: Song): Promise<unknown> {
    const jobs = this.runs(song).map((r) => this.find(r) ?? this.begin(r))
    await Promise.all(jobs.map((e) => e.job))
    return jobs.find((e) => e.error !== undefined)?.error ?? null
  }

  error(clip: Clip): unknown {
    const own = this.reach(clip)
    return own && [...this.entries].find((e) => e.error !== undefined && covers(e, own))?.error
  }

  prune(song: Song): void {
    const used = this.used(song)
    for (const e of this.entries) if (!used.has(e)) this.entries.delete(e)
  }

  retry(): void {
    for (const e of this.entries) if (e.error !== undefined) this.entries.delete(e)
  }

  bytes(): number {
    return [...this.entries].reduce((n, { sound }) => n + (sound ? sound.buffer.length * sound.buffer.numberOfChannels * 4 : 0), 0)
  }

  private used(song: Song): Set<Entry> {
    const out = new Set<Entry | undefined>()
    for (const r of this.runs(song)) out.add(this.find(r))
    for (const c of stretchedClips(song)) {
      const own = this.reach(c), run = own && this.runs(song).find((r) => covers(r, own))
      if (run && !this.ready(run)) out.add(this.ready(own))
    }
    out.delete(undefined)
    return out as Set<Entry>
  }

  private reach(c: Clip): Run | undefined {
    const file = this.files.get(c.source_rel), to = Math.min(c.src_end, file?.duration ?? 0)
    return file && to > c.src_start && tempoOf(c) !== 1 ? { source: c.source_rel, tempo: tempoOf(c), from: c.src_start, to } : undefined
  }

  /** Ausschnitte, die sich berühren oder überlappen, als ein Stück */
  private runs(song: Song): Run[] {
    const out: Run[] = []
    for (const r of stretchedClips(song).flatMap((c) => this.reach(c) ?? []).sort((a, b) => a.from - b.from)) {
      const left = out.find((x) => x.source === r.source && x.tempo === r.tempo && r.from <= x.to + TINY)
      if (left) left.to = Math.max(left.to, r.to)
      else out.push({ ...r })
    }
    return out
  }

  /** Fertige gehen vor, damit nichts neu gerechnet wird, was in einem längeren Klang schon steckt. */
  // Gescheitertes gilt nur für genau diesen Ausschnitt: Ein kürzerer passt vielleicht in den Speicher.
  private find = (run: Run): Entry | undefined => this.ready(run) ?? [...this.entries].find((e) => covers(e, run) && (e.error === undefined || covers(run, e)))
  private ready = (run: Run): Entry | undefined => [...this.entries].find((e) => e.sound && covers(e, run))

  private begin(run: Run): Entry {
    const entry: Entry = { ...run, job: Promise.resolve() }
    this.entries.add(entry)
    // Einer nach dem anderen: Rechnen braucht selbst Speicher.
    const job = this.working.then(() => this.make(entry)).catch((e: unknown) => { entry.error = e instanceof EngineError ? e : new EngineError("stretch_unavailable", e) })
    this.working = entry.job = job
    return entry
  }

  private async make(entry: Entry): Promise<void> {
    const file = this.files.get(entry.source)
    if (!this.entries.has(entry) || !file) return          // inzwischen vergessen
    const need = ((entry.to - entry.from) / entry.tempo) * file.sampleRate * file.numberOfChannels * 4
    if (need > this.files.room()) throw new EngineError("sample_too_large")
    const buffer = await this.stretch(file, entry.from, entry.to, entry.tempo)
    if (!this.entries.has(entry)) return
    if (buffer.length * buffer.numberOfChannels * 4 > this.files.room()) throw new EngineError("sample_too_large")
    entry.sound = { buffer, from: entry.from }
  }
}
