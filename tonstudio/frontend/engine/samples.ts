// Eigene Samples eines Songs: laden, einmal dekodieren, im Speicher begrenzen. Gleich für Wiedergabe, Render und Vorhören.
import type { MidiTrack, Song } from "../types"
import { EngineError } from "./errors"

export const MAX_SAMPLE_BYTES = 50 * 1024 * 1024
/** Eine Fassung aus „Produzieren“ darf etwas länger sein als ihre Vorlage. */
export const MAX_SAMPLE_S = 330
/** Alle zusammen, entpackt. Fünf Minuten in Stereo bei 48 kHz brauchen 115 MB. */
export const MAX_DECODED_BYTES = 256 * 1024 * 1024
/** So viele Dateien laden zugleich */
const PARALLEL = 4

type Entry = { job: Promise<void>; buffer?: AudioBuffer; error?: unknown }

const padsOf = (song: Song) => song.tracks.flatMap((t) => (t.kind === "midi" ? Object.values(t.pads ?? {}) : []))
const clipsOf = (song: Song) => song.tracks.flatMap((t) => (t.kind === "audio" ? t.clips : []))
const loopsOf = (song: Song) => song.tracks.flatMap((t) => (t.kind === "audio" ? Object.values(t.slots ?? {}) : []))
/** Datei, die im Render fehlen würde, und die Spuren, die sie brauchen */
export interface MissingSource {
  source: string
  trackIds: string[]
  /** `sample_unavailable`: Es gibt sie nicht oder sie ist unlesbar. `sample_too_large`: Datei, Dauer oder alle zusammen passen nicht. */
  error: unknown
}

const sources = (song: Song): string[] => [...new Set([...padsOf(song), ...clipsOf(song), ...loopsOf(song)].flatMap((x) => (x ? [x.source_rel] : [])))]

/** Der Song nur mit den Pads, deren Sample es gibt. Für die übrigen klingt die Klangbank. Fehlt nichts, bleibt er derselbe. */
export function keepPads(song: Song, has: (source: string) => boolean): Song {
  if (padsOf(song).every((pad) => !pad || has(pad.source_rel))) return song
  const tracks = song.tracks.map((t) => {
    if (t.kind !== "midi" || !t.pads) return t
    const left = Object.entries(t.pads).filter(([, pad]) => pad && has(pad.source_rel))
    return left.length === Object.keys(t.pads).length ? t : { ...t, pads: Object.fromEntries(left) } as MidiTrack
  })
  return { ...song, tracks }
}

export class SampleStore {
  private readonly entries = new Map<string, Entry>()
  private readonly read: (source: string) => Promise<ArrayBuffer>
  private readonly decode: (data: ArrayBuffer) => Promise<AudioBuffer>
  private running = 0
  private readonly waiting: (() => void)[] = []

  /** `read` holt die Datei, `decode` siehe `decoder` */
  constructor(read: (source: string) => Promise<ArrayBuffer>, decode: (data: ArrayBuffer) => Promise<AudioBuffer>) {
    this.read = read
    this.decode = decode
  }

  readonly get = (source: string): AudioBuffer | undefined => this.entries.get(source)?.buffer

  /** Was sich jetzt schon spielen lässt */
  playable(song: Song): Song {
    return keepPads(song, (source) => this.get(source) !== undefined)
  }

  /** Alles geladen oder gescheitert, `load` hätte nichts zu tun */
  settled(song: Song): boolean {
    return sources(song).every((s) => { const e = this.entries.get(s); return e !== undefined && (e.buffer ?? e.error) !== undefined })
  }

  /** Lädt, was fehlt. Liefert den ersten Fehler, auch einen bekannten, sonst `null`. */
  async load(song: Song): Promise<unknown> {
    const wanted = sources(song)
    await Promise.all(wanted.map((s) => (this.entries.get(s) ?? this.begin(s)).job))
    return wanted.map((s) => this.entries.get(s)?.error).find((e) => e !== undefined) ?? null
  }

  /**
   * Lädt alles und sagt, welche Dateien von Audio-Clips und eigenen Samples fehlen. Vor einem Export fragen: `renderOffline`
   * macht daraus Stille oder den Ersatzklang. Loops auf Launchpad-Plätzen zählen nicht, sie stehen nicht im Render.
   */
  async missing(song: Song): Promise<MissingSource[]> {
    await this.load(song)
    const out = new Map<string, MissingSource>()
    for (const t of song.tracks) {
      for (const x of t.kind === "audio" ? t.clips : Object.values(t.pads ?? {})) {
        if (!x || this.get(x.source_rel)) continue
        const entry = out.get(x.source_rel) ?? { source: x.source_rel, trackIds: [], error: this.entries.get(x.source_rel)?.error }
        if (!entry.trackIds.includes(t.id)) entry.trackIds.push(t.id)
        out.set(x.source_rel, entry)
      }
    }
    return [...out.values()]
  }

  /** Vergisst, was der Song nicht mehr braucht. */
  prune(song: Song): void {
    const wanted = new Set(sources(song))
    for (const source of this.entries.keys()) if (!wanted.has(source)) this.entries.delete(source)
  }

  /** Gescheiterte dürfen es noch einmal versuchen. */
  retry(): void {
    for (const [source, entry] of this.entries) if (entry.error !== undefined) this.entries.delete(source)
  }

  private begin(source: string): Entry {
    const entry: Entry = { job: Promise.resolve() }
    this.entries.set(source, entry)
    entry.job = this.open(source).then(
      (buffer) => {
        if (this.entries.get(source) !== entry) return
        if (this.bytes() + bytesOf(buffer) > MAX_DECODED_BYTES) entry.error = new EngineError("sample_too_large")
        else entry.buffer = buffer
      },
      (e: unknown) => { entry.error = e instanceof EngineError ? e : new EngineError("sample_unavailable", e) })
    return entry
  }

  private async open(source: string): Promise<AudioBuffer> {
    if (this.running >= PARALLEL) await new Promise<void>((go) => this.waiting.push(go))
    this.running++
    try {
      const data = await this.read(source)
      if (data.byteLength > MAX_SAMPLE_BYTES) throw new EngineError("sample_too_large")
      return await this.decode(data)
    } finally {
      this.running--
      this.waiting.shift()?.()
    }
  }

  private bytes(): number {
    return [...this.entries.values()].reduce((n, { buffer }) => n + (buffer ? bytesOf(buffer) : 0), 0)
  }
}

const bytesOf = (b: AudioBuffer) => b.length * b.numberOfChannels * 4

/** Dekodiert für eine Abtastrate. Die Dauer wird vorher gelesen: Eine kleine Datei kann Stunden enthalten. */
export const decoder = (sampleRate: number) => async (data: ArrayBuffer): Promise<AudioBuffer> => {
  if (await seconds(data) > MAX_SAMPLE_S) throw new EngineError("sample_too_large")
  return new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate }).decodeAudioData(data)
}

function seconds(data: ArrayBuffer): Promise<number> {
  const url = URL.createObjectURL(new Blob([data]))
  const audio = new Audio()
  return new Promise<number>((done, fail) => {
    audio.onloadedmetadata = () => done(audio.duration)
    audio.onerror = () => fail(new EngineError("sample_unavailable", audio.error))
    audio.preload = "metadata"
    audio.src = url
  }).finally(() => {
    audio.removeAttribute("src")
    URL.revokeObjectURL(url)
  })
}
