// Stellt für einen Render alles bereit, was der Klangmotor sonst vom Browser bekommt, und räumt danach genau auf.
import process from "node:process"
import { AnalyserNode } from "./analyser"
import { BiquadFilterNode } from "./biquad"
import { AudioBuffer } from "./buffer"
import { AudioBufferSourceNode } from "./bufferSource"
import { DynamicsCompressorNode } from "./compressor"
import { ConvolverNode } from "./convolver"
import { AudioDestinationNode, OfflineAudioContext } from "./context"
import { AudioNode } from "./node"
import { ChannelMergerNode, ChannelSplitterNode, ConstantSourceNode, DelayNode, GainNode, StereoPannerNode } from "./nodes"
import { OscillatorNode } from "./oscillator"
import { AudioParam } from "./param"
import { WaveShaperNode } from "./shaper"
import { AudioWorklet, AudioWorkletNode } from "./worklet"
import { enter, WORKLET_GLOBALS } from "./workletScope"

const CLASSES = {
  AnalyserNode, AudioBuffer, AudioBufferSourceNode, AudioDestinationNode, AudioNode, AudioParam, AudioWorklet, AudioWorkletNode, BiquadFilterNode,
  ChannelMergerNode, ChannelSplitterNode, ConstantSourceNode, ConvolverNode, DelayNode, DynamicsCompressorNode, GainNode, StereoPannerNode,
  OscillatorNode, WaveShaperNode,
}

let busy = false

/**
 * Führt `work` mit den Web-Audio-Klassen in globalThis aus. Danach steht dort wieder genau, was vorher da war, auch nach einem
 * Fehler. Läuft dann noch ein Kontext, etwa nach einem Abbruch, wird er vorher beendet.
 */
export async function withWebAudio<T>(work: () => Promise<T>): Promise<T> {
  if (busy) throw new Error("In diesem Prozess läuft schon ein Render. Jeder weitere braucht einen eigenen Prozess")
  busy = true
  const contexts = new Set<OfflineAudioContext>(), renders: Promise<unknown>[] = []
  let restore = () => {}, lost: (reason: unknown) => void = () => {}
  try {
    // Scheitert ein Prozessor schon vor dem Rechnen, wartete der Klangmotor sonst ewig auf dessen Antwort.
    return await new Promise<T>((done, fail) => {
      class OwnContext extends OfflineAudioContext {
        // Wie die eingebauten Klassen: ein Name, unter dem Fehler ihn nennen
        static override readonly name = "OfflineAudioContext"

        constructor(...given: ConstructorParameters<typeof OfflineAudioContext>) {
          super(...given)
          contexts.add(this)
        }

        override startRendering(): Promise<AudioBuffer> {
          const render = super.startRendering()
          renders.push(render)
          return render
        }

        override stop(reason: unknown): void {
          if (this.state === "closed") return
          super.stop(reason)
          fail(reason)
        }
      }
      // Versprechen, auf die niemand wartet, sind im Browser nur eine Warnung, Node beendet daran den Prozess. SpessaSynth lässt
      // beim Aufräumen welche zurück. Der erste Grund gilt, dieser hier zählt also nur, wenn es noch keinen gibt.
      lost = fail
      process.on("unhandledRejection", lost)
      restore = install(OwnContext as typeof OfflineAudioContext)
      work().then(done, fail)
    })
  } finally {
    for (const context of contexts) context.stop(new DOMException("Der Render ist schon zu Ende", "AbortError"))
    await Promise.allSettled(renders)
    // Letzte Nachrichten, etwa zum Beenden der Prozessoren, brauchen die Globalen noch.
    await new Promise<void>((resolve) => { setTimeout(resolve) })
    process.off("unhandledRejection", lost)
    restore()
    enter(null)
    busy = false
  }
}

/** Setzt alles in globalThis ein, ergibt das Zurücksetzen. */
function install(Context: typeof OfflineAudioContext): () => void {
  const values = { ...CLASSES, OfflineAudioContext: Context, isSecureContext: true, document: page() }
  const all: PropertyDescriptorMap = { ...WORKLET_GLOBALS }
  for (const [name, value] of Object.entries(values)) all[name] = { value, writable: true }
  const before = new Map<string, PropertyDescriptor | undefined>()
  const restore = () => {
    for (const [name, old] of before) {
      if (old) Object.defineProperty(globalThis, name, old)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
  try {
    for (const [name, now] of Object.entries(all)) {
      const old = Object.getOwnPropertyDescriptor(globalThis, name)
      Object.defineProperty(globalThis, name, { ...now, configurable: true, enumerable: false })
      before.set(name, old)
    }
  } catch (e) {
    restore()
    throw e
  }
  return restore
}

interface Frame {
  hidden: boolean
  onload: (() => void) | null
  contentWindow: typeof globalThis | null
  setAttribute: () => void
  remove: () => void
}

/** Ersatz für das unsichtbare Fenster aus engine/offlineFrame.ts. In Node gibt es nur eines, also ist es dieses. */
function page() {
  return {
    createElement(tag: string): Frame {
      if (tag !== "iframe") throw new DOMException(`Ein Element „${tag}“ gibt es beim Rendern ohne Browser nicht`, "NotSupportedError")
      const frame: Frame = { hidden: false, onload: null, contentWindow: null, setAttribute() {}, remove() { frame.contentWindow = null } }
      return frame
    },
    body: {
      append(frame: Frame): void {
        frame.contentWindow = globalThis
        queueMicrotask(() => frame.onload?.())
      },
    },
  }
}
