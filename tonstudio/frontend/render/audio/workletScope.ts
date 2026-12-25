// Umgebung der Worklet-Dateien: lädt sie, merkt sich ihre Prozessoren und stellt die Globalen, die sie erwarten.
// Die Globalen selbst setzt realm.ts ein, denn sie gelten im ganzen Prozess.
import { pathToFileURL } from "node:url"
import type { Port } from "./messagePort"
import type { RenderClock } from "./ports"

export interface ParamDescriptor {
  name: string
  defaultValue?: number
  minValue?: number
  maxValue?: number
  automationRate?: "a-rate" | "k-rate"
}
export type Sides = Float32Array[]
export interface Processor {
  readonly port: Port
  process(inputs: Sides[], outputs: Sides[], parameters: Record<string, Float32Array>): unknown
}
export interface ProcessorClass {
  new (options: unknown): Processor
  readonly parameterDescriptors?: Iterable<ParamDescriptor>
}
export type Registry = Map<string, ProcessorClass>

/** Uhr des Renders, für den gerade ein Worklet arbeitet */
let clock: RenderClock | null = null
/** Hierhin meldet sich die Datei, die gerade lädt */
let target: Registry | null = null
/** Anschluss für den Prozessor, der gerade entsteht */
let nextPort: Port | null = null
/** Node lädt jede Datei nur einmal. Eigene Fassung je Abtastrate, falls eine Datei sie schon beim Laden liest. */
const loaded = new Map<string, Promise<Registry>>()
let queue: Promise<unknown> = Promise.resolve()

/** Ab jetzt lesen die Globalen von dieser Uhr. Sie gilt weiter, denn Prozessoren arbeiten auch nach einem `await`. */
export function enter(next: RenderClock | null): void {
  clock = next
}

export class AudioWorkletProcessor {
  readonly port: Port

  constructor() {
    if (!nextPort) throw new TypeError("Prozessoren legt nur ein AudioWorkletNode an")
    this.port = nextPort
    nextPort = null
  }
}

function registerProcessor(name: string, processor: ProcessorClass): void {
  if (!target) throw new DOMException("Prozessoren lassen sich nur beim Laden einer Worklet-Datei anmelden", "InvalidStateError")
  if (target.has(name)) throw new DOMException(`Den Prozessor „${name}“ gibt es schon`, "NotSupportedError")
  target.set(name, processor)
}

/** Globale einer Worklet-Datei, zum Einsetzen in globalThis */
export const WORKLET_GLOBALS: PropertyDescriptorMap = {
  AudioWorkletProcessor: { value: AudioWorkletProcessor },
  registerProcessor: { value: registerProcessor },
  sampleRate: { get: () => clock?.sampleRate },
  currentTime: { get: () => clock?.currentTime },
  currentFrame: { get: () => clock?.currentFrame },
}

/** Legt einen Prozessor an, `port` ist sein Ende der Verbindung. */
export function construct(kind: ProcessorClass, options: unknown, port: Port, context: RenderClock): Processor {
  enter(context)
  nextPort = port
  try {
    return new kind(options)
  } finally {
    nextPort = null
  }
}

/** Prozessoren aus dieser Datei. Immer nur eine Datei lädt, sonst wäre unklar, wer sich anmeldet. */
function load(path: string, context: RenderClock): Promise<Registry> {
  if (!path.startsWith("/") && !path.startsWith("file:")) return Promise.reject(new DOMException(`Worklets lädt der Render nur aus Dateien mit vollem Pfad, nicht „${path}“`, "AbortError"))
  const url = `${path.startsWith("/") ? pathToFileURL(path).href : path}?rate=${context.sampleRate}`
  const known = loaded.get(url)
  if (known) return known
  const work = queue.then(async () => {
    const found: Registry = new Map()
    enter(context)
    target = found
    try {
      await import(/* @vite-ignore */ url)
    } finally {
      target = null
    }
    return found
  })
  loaded.set(url, work)
  queue = work.catch(() => { loaded.delete(url) })
  return work
}

/** `audioWorklet` eines Kontexts */
export class AudioWorklet {
  readonly processors: Registry = new Map()
  private readonly context: RenderClock

  constructor(context: RenderClock) {
    this.context = context
  }

  async addModule(path: string): Promise<void> {
    for (const [name, processor] of await load(String(path), this.context)) {
      const known = this.processors.get(name)
      if (known && known !== processor) throw new DOMException(`Den Prozessor „${name}“ gibt es schon`, "NotSupportedError")
      this.processors.set(name, processor)
    }
  }
}
