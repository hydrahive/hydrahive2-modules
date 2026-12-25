// Umgebung der Worklet-Dateien: lädt sie, merkt sich ihre Prozessoren und stellt die Globalen, die sie erwarten.
// Die Globalen selbst setzt realm.ts ein, denn sie gelten im ganzen Prozess.
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { compileFunction } from "node:vm"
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
/** Schon geladene Dateien, je Abtastrate eigens: Eine Datei darf sie schon beim Laden lesen. */
const loaded = new Map<string, Registry>()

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

/**
 * Prozessoren aus dieser Datei. Sie läuft als Funktion statt über `import`: Das hinge davon ab, ob Node die Datei für ein Modul
 * hält, und liefe je Datei nur einmal. Eigene Importe kann sie deshalb nicht haben.
 */
function load(path: string, context: RenderClock): Registry {
  if (!path.startsWith("/") && !path.startsWith("file:")) throw new DOMException(`Worklets lädt der Render nur aus Dateien mit vollem Pfad, nicht „${path}“`, "AbortError")
  const filename = path.startsWith("/") ? path : fileURLToPath(path), id = `${context.sampleRate} ${filename}`
  const known = loaded.get(id)
  if (known) return known
  const found: Registry = new Map()
  // Module sind immer streng. In derselben Zeile, damit Zeilennummern in Fehlern stimmen.
  const run = compileFunction(`"use strict";${readFileSync(filename, "utf8")}`, [], { filename }) as () => void
  enter(context)
  target = found
  try {
    run()
  } finally {
    target = null
  }
  loaded.set(id, found)
  return found
}

/** `audioWorklet` eines Kontexts */
export class AudioWorklet {
  readonly processors: Registry = new Map()
  private readonly context: RenderClock

  constructor(context: RenderClock) {
    this.context = context
  }

  async addModule(path: string): Promise<void> {
    for (const [name, processor] of load(String(path), this.context)) {
      const known = this.processors.get(name)
      if (known && known !== processor) throw new DOMException(`Den Prozessor „${name}“ gibt es schon`, "NotSupportedError")
      this.processors.set(name, processor)
    }
  }
}
