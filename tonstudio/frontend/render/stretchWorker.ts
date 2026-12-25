// Entsprechung zu engine/stretch.worker.js ohne Web Worker. engine/stretchSound.ts läuft damit unverändert, auch seine Einstellungen
// gelten weiter. Wer dort am Ablauf etwas ändert, muss es hier auch tun.
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { compileFunction } from "node:vm"

const BLOCK = 128
/** Letzte Zeile der Bibliothek. Als Funktion ausgeführt darf sie nichts exportieren, gebraucht wird hier nur ihr Prozessor. */
const EXPORT = /export default _export;\s*$/

interface Order {
  lib: string
  channels: Float32Array[]
  rate: number
  input: number
  frames: number
  lead: number
  tempo: number
  config: object
}
interface Processor {
  port: { answer?: (message: [id: unknown, value?: unknown]) => void; onmessage: (event: { data: unknown[] }) => void }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): unknown
}
type ProcessorClass = new (options: object) => Processor
/** Globale, die die Bibliothek erwartet. Sie sieht nur diese, nicht die des laufenden Renders. */
interface Scope {
  sampleRate: number
  currentTime: number
}

function load(lib: string, scope: Scope): ProcessorClass {
  const filename = fileURLToPath(lib), source = readFileSync(filename, "utf8")
  if (!EXPORT.test(source)) throw new Error("Die Bibliothek zum Dehnen sieht anders aus als erwartet")
  let made: ProcessorClass | undefined
  const own = Object.assign(scope, {
    AudioWorkletProcessor: class {
      port = { postMessage: (message: [unknown]) => { (this.port as unknown as Processor["port"]).answer?.(message) } }
    },
    registerProcessor: (_name: string, kind: ProcessorClass) => { made = kind },
  })
  const run = compileFunction(source.replace(EXPORT, ""), [], { filename, contextExtensions: [own] }) as () => void
  run()
  if (!made) throw new Error("Die Bibliothek zum Dehnen hat keinen Prozessor angemeldet")
  return made
}

async function stretch({ lib, channels, rate, input, frames, lead, tempo, config }: Order): Promise<Float32Array[]> {
  const scope: Scope = { sampleRate: rate, currentTime: 0 }, Kind = load(lib, scope)
  const processor = new Kind({ numberOfOutputs: 1, outputChannelCount: [channels.length] }), waiting = new Map<unknown, (value: unknown) => void>()
  await new Promise<void>((ready) => { processor.port.answer = ([id, value]) => (id === "ready" ? ready() : waiting.get(id)?.(value)) })
  let id = 0
  const call = (...message: unknown[]) => new Promise((done) => { waiting.set(++id, done); processor.port.onmessage({ data: [id, ...message] }) })
  await call("configure", config)
  await call("addBuffers", channels)
  const before = Math.ceil(lead / BLOCK) * BLOCK
  await call("schedule", { active: true, input: input - (before / rate) * tempo, output: 0, outputTime: 0, rate: tempo })
  const out = channels.map(() => new Float32Array(frames)), block = channels.map(() => new Float32Array(BLOCK))
  for (let at = -before; at < frames; at += BLOCK) {
    scope.currentTime = (at + before) / rate
    processor.process([], [block])
    if (at >= 0) block.forEach((b, c) => out[c].set(b.subarray(0, Math.min(BLOCK, frames - at)), at))
  }
  return out
}

/** So viel vom Web Worker, wie engine/stretchSound.ts braucht. Er rechnet im selben Thread. */
class StretchWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null

  postMessage(order: Order): void {
    stretch(order).then((out) => ({ out }), (e: unknown) => ({ error: String(e) })).then((data) => this.onmessage?.({ data }))
  }

  terminate(): void {
    this.onmessage = null
  }
}

/** Führt `work` so aus, dass engine/stretchSound.ts darin dehnen kann. Danach ist globalThis wie vorher. */
export async function withStretchWorker<T>(work: () => Promise<T>): Promise<T> {
  // `location`: Damit wird aus einem vollen Pfad eine Dateiadresse.
  const own = { Worker: StretchWorker, location: { href: "file:///" } }
  const before = Object.keys(own).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  for (const [name, value] of Object.entries(own)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  try {
    return await work()
  } finally {
    for (const [name, old] of before) {
      if (old) Object.defineProperty(globalThis, name, old)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}
