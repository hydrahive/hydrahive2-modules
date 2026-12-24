// Eigene Samples eines Songs: laden, einmal dekodieren, im Speicher begrenzen. Gleich für Wiedergabe, Render und Vorhören.
import { tempoOf } from "../edit/clipTime"
import type { Clip, MidiTrack, Song } from "../types"
import { EngineError } from "./errors"
import type { StretchedSound } from "./loopPieces"
import { noStretch, Stretches, type Stretch } from "./stretches"

export const MAX_SAMPLE_BYTES = 50 * 1024 * 1024
/** Eine Fassung aus „Produzieren“ darf etwas länger sein als ihre Vorlage. */
export const MAX_SAMPLE_S = 330
const MB = 1024 * 1024
/** Alle zusammen, entpackt, auf jedem Gerät. Fünf Minuten in Stereo bei 48 kHz brauchen 110 MB. */
export const MIN_DECODED_BYTES = 256 * MB
export const MAX_DECODED_BYTES = 1024 * MB

type Device = { deviceMemory?: number; maxTouchPoints?: number }
/**
 * Wie viel entpackter Klang auf dieses Gerät passt: ein Achtel seines Speichers. Ein Export mit anderer Abtastrate braucht
 * kurz einen zweiten Vorrat, dann ist es ein Viertel. Firefox und Safari nennen ihren Speicher nicht: Dort gilt am Rechner
 * die Mitte, auf Handy und Tablet die alte Grenze, denn sie schließen eine zu große Seite ohne Warnung.
 */
export function decodedLimit({ deviceMemory, maxTouchPoints }: Device = navigator as Device): number {
  const bytes = deviceMemory ? deviceMemory * 128 * MB : maxTouchPoints ? MIN_DECODED_BYTES : 512 * MB
  return Math.min(MAX_DECODED_BYTES, Math.max(MIN_DECODED_BYTES, bytes))
}
/** So viele Dateien laden zugleich. Entpackt wird eine nach der anderen, sonst stünden vier ungeprüft im Speicher. */
const PARALLEL = 4

/** Entpackt eine Datei. `room`: So viele Bytes sind noch frei, was sicher nicht passt, wird gar nicht erst entpackt. */
type Decode = (data: ArrayBuffer, room: number) => Promise<AudioBuffer>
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
  private readonly decode: Decode
  private readonly limit: number
  private readonly stretch: Stretch
  private readonly stretches: Stretches
  private running = 0
  private decoding: Promise<unknown> = Promise.resolve()
  private readonly waiting: (() => void)[] = []

  /** `read` holt die Datei, `decode` siehe `decoder`, `stretch` dehnt Clips mit eigenem Tempo */
  constructor(read: (source: string) => Promise<ArrayBuffer>, decode: Decode, limit = decodedLimit(), stretch: Stretch = noStretch) {
    this.read = read
    this.stretch = stretch
    this.stretches = new Stretches({ get: this.get, room: () => this.limit - this.bytes() }, stretch)
    this.decode = decode
    this.limit = limit
  }

  /**
   * Eigener Vorrat für einen langen Lauf. Er übernimmt, was der Song braucht und schon entpackt ist, ohne es zu verdoppeln.
   * Löscht hier jemand eine Datei (`prune`), behält er sie. Mit `decode` (andere Abtastrate) fängt er leer an.
   */
  fork(song: Song, decode?: Decode): SampleStore {
    const own = new SampleStore(this.read, decode ?? this.decode, this.limit, this.stretch)
    if (!decode) for (const s of sources(song)) if (this.get(s)) own.entries.set(s, this.entries.get(s)!)
    if (!decode) own.stretches.adopt(this.stretches, song)
    return own
  }

  readonly get = (source: string): AudioBuffer | undefined => this.entries.get(source)?.buffer

  /** Gedehnter Klang der Clips mit eigenem Tempo, `undefined`: noch nicht fertig oder gescheitert */
  stretched(song: Song): (clip: Clip) => StretchedSound | undefined {
    return this.stretches.of(song)
  }

  /** Was sich jetzt schon spielen lässt */
  playable(song: Song): Song {
    return keepPads(song, (source) => this.get(source) !== undefined)
  }

  /** Alles geladen oder gescheitert, `load` hätte nichts zu tun */
  settled(song: Song): boolean {
    return sources(song).every((s) => { const e = this.entries.get(s); return e !== undefined && (e.buffer ?? e.error) !== undefined }) && this.stretches.settled(song)
  }

  /** Lädt und dehnt, was fehlt. Liefert den ersten Fehler, auch einen bekannten, sonst `null`. `files`: Die Dateien sind da, gedehnt wird noch. */
  async load(song: Song, files?: () => void): Promise<unknown> {
    const wanted = sources(song)
    await Promise.all(wanted.map((s) => (this.entries.get(s) ?? this.begin(s)).job))
    if (!this.stretches.settled(song)) files?.()
    const failed = await this.stretches.load(song)
    return wanted.map((s) => this.entries.get(s)?.error).find((e) => e !== undefined) ?? failed
  }

  /**
   * Lädt alles und sagt, welche Dateien von Audio-Clips und eigenen Samples fehlen. Vor einem Export fragen: `renderOffline`
   * macht daraus Stille oder den Ersatzklang. Loops auf Launchpad-Plätzen zählen nicht, sie stehen nicht im Render.
   */
  async missing(song: Song): Promise<MissingSource[]> {
    await this.load(song)
    const out = new Map<string, MissingSource>(), stretched = this.stretched(song)
    for (const t of song.tracks) {
      for (const x of t.kind === "audio" ? t.clips : Object.values(t.pads ?? {})) {
        if (!x) continue
        const clip = "src_end" in x && tempoOf(x) !== 1 ? x : null
        if (this.get(x.source_rel) && (!clip || stretched(clip))) continue
        const entry = out.get(x.source_rel) ?? { source: x.source_rel, trackIds: [], error: this.entries.get(x.source_rel)?.error ?? (clip && this.stretches.error(clip)) }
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
    this.stretches.prune(song)
  }

  /** Gescheiterte dürfen es noch einmal versuchen. */
  retry(): void {
    for (const [source, entry] of this.entries) if (entry.error !== undefined) this.entries.delete(source)
    this.stretches.retry()
  }

  private begin(source: string): Entry {
    const entry: Entry = { job: Promise.resolve() }
    this.entries.set(source, entry)
    entry.job = this.open(source, entry).catch((e: unknown) => { entry.error = e instanceof EngineError ? e : new EngineError("sample_unavailable", e) })
    return entry
  }

  private async open(source: string, entry: Entry): Promise<void> {
    if (this.running >= PARALLEL) await new Promise<void>((go) => this.waiting.push(go))
    this.running++
    try {
      const data = await this.read(source)
      if (data.byteLength > MAX_SAMPLE_BYTES) throw new EngineError("sample_too_large")
      const job = this.decoding.then(() => this.unpack(source, entry, data))
      this.decoding = job.catch(() => undefined)
      await job
    } finally {
      this.running--
      this.waiting.shift()?.()
    }
  }

  private async unpack(source: string, entry: Entry, data: ArrayBuffer): Promise<void> {
    if (this.entries.get(source) !== entry) return          // inzwischen vergessen
    const buffer = await this.decode(data, this.limit - this.bytes())
    if (this.entries.get(source) !== entry) return
    if (this.bytes() + bytesOf(buffer) > this.limit) throw new EngineError("sample_too_large")
    entry.buffer = buffer
  }

  private bytes(): number {
    return [...this.entries.values()].reduce((n, { buffer }) => n + (buffer ? bytesOf(buffer) : 0), this.stretches.bytes())
  }
}

const bytesOf = (b: AudioBuffer) => b.length * b.numberOfChannels * 4

/** Meldet sich der Browser so lange nicht, gilt die Datei als unlesbar. Sonst warteten alle weiteren auf sie. */
const READ_MS = 20_000

/** Dekodiert für eine Abtastrate. Die Dauer wird vorher gelesen: Eine kleine Datei kann Stunden enthalten. */
export const decoder = (sampleRate: number) => async (data: ArrayBuffer, room = Infinity): Promise<AudioBuffer> => {
  const length = await seconds(data)
  // Mindestens ein Kanal. Wie viele es sind, zeigt sich erst beim Entpacken.
  if (length > MAX_SAMPLE_S || length * sampleRate * 4 > room) throw new EngineError("sample_too_large")
  return new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate }).decodeAudioData(data)
}

function seconds(data: ArrayBuffer): Promise<number> {
  const url = URL.createObjectURL(new Blob([data]))
  const audio = new Audio()
  let timer: ReturnType<typeof setTimeout>
  return new Promise<number>((done, fail) => {
    timer = setTimeout(() => fail(new EngineError("sample_unavailable", new Error("timeout"))), READ_MS)
    audio.onloadedmetadata = () => done(audio.duration)
    audio.onerror = () => fail(new EngineError("sample_unavailable", audio.error))
    audio.preload = "metadata"
    audio.src = url
  }).finally(() => {
    clearTimeout(timer)
    audio.removeAttribute("src")
    URL.revokeObjectURL(url)
  })
}
