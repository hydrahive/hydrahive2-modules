import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { inOwnFrame } from "../../engine/offlineFrame"
import type { OfflineAudioContext } from "./context"
import type { PortEvent } from "./messagePort"
import { MISSING } from "./missing"
import { withWebAudio } from "./realm"
import { AudioWorkletNode } from "./worklet"

const RATE = 48000
const processors = fileURLToPath(new URL("./testProcessors.worklet.js", import.meta.url))
const open = (length: number) => new globalThis.OfflineAudioContext(1, length, RATE) as unknown as OfflineAudioContext

async function echo(length: number): Promise<{ ctx: OfflineAudioContext; node: AudioWorkletNode; got: unknown[] }> {
  const ctx = open(length), got: unknown[] = []
  await ctx.audioWorklet.addModule(processors)
  const node = new AudioWorkletNode(ctx, "echo")
  node.port.onmessage = ({ data }: PortEvent) => { got.push(data) }
  node.connect(ctx.destination)
  return { ctx, node, got }
}

/** Alles, was in globalThis steht, samt Eigenschaften */
const snapshot = () => Object.getOwnPropertyDescriptors(globalThis) as Record<string, PropertyDescriptor>
// Node legt beim ersten Lesen mancher Globalen selbst noch etwas an.
snapshot()

describe("Nachrichten", () => {
  it("kommen vor dem ersten Block an, in Reihenfolge und als Kopie", () => withWebAudio(async () => {
    const { ctx, node, got } = await echo(256), list = [1], more: unknown[] = []
    node.port.addEventListener("message", ({ data }) => { more.push(data) })
    node.port.postMessage(list)
    list.push(2)
    for (const n of [2, 3, 4]) node.port.postMessage(n)
    const out = (await ctx.startRendering()).getChannelData(0)
    expect([out[0], out[255]]).toEqual([4, 4])
    expect(got).toEqual([[1], 2, 3, 4])
    expect(more).toEqual(got)
  }))

  it("mit transfer wandert der Puffer hinüber und ist hier leer", () => withWebAudio(async () => {
    const { ctx, node, got } = await echo(1), data = Float32Array.of(1, 2)
    node.port.postMessage(data, [data.buffer])
    expect(data.length).toBe(0)
    await ctx.startRendering()
    expect(got).toEqual([Float32Array.of(1, 2)])
  }))

  it("in einem Halt geschickt gelten sie danach", () => withWebAudio(async () => {
    const { ctx, node } = await echo(512)
    void ctx.suspend(256 / RATE).then(async () => {
      node.port.postMessage("x")
      await new Promise((resolve) => { setTimeout(resolve) })
      return ctx.resume()
    })
    const out = (await ctx.startRendering()).getChannelData(0)
    expect([out[255], out[256]]).toEqual([0, 1])
  }))

  it("wirft der Empfänger, endet der Render, auch wenn noch keiner rechnet", async () => {
    await expect(withWebAudio(async () => {
      const { node } = await echo(256)
      node.port.postMessage("throw")
      // Wie der Klangmotor, der auf eine Antwort wartet
      return new Promise<never>(() => {})
    })).rejects.toThrow("Nachricht kaputt")
  })
})

describe("Umgebung", () => {
  it("steht nur während des Renders da, das eigene Fenster geht auf", async () => {
    const before = snapshot()
    const seen = await withWebAudio(() => inOwnFrame(async (realm) => {
      const ctx = new realm.OfflineAudioContext({ length: 128, sampleRate: 44100 })
      const buffer = await ctx.startRendering()
      return [isSecureContext, ctx instanceof globalThis.OfflineAudioContext, buffer instanceof AudioBuffer, globalThis.OfflineAudioContext.name, ctx.state]
    }))
    expect(seen).toEqual([true, true, true, "OfflineAudioContext", "closed"])
    expect(snapshot()).toEqual(before)
  })

  it("ist nach einem Fehler genau wie vorher, auch was schon da war", async () => {
    Object.defineProperty(globalThis, "isSecureContext", { get: () => "alt", configurable: true, enumerable: true })
    try {
      const before = snapshot()
      await expect(withWebAudio(async () => { throw new Error("Absicht") })).rejects.toThrow("Absicht")
      await expect(withWebAudio(() => { throw new Error("sofort") })).rejects.toThrow("sofort")
      expect(snapshot()).toEqual(before)
    } finally {
      Reflect.deleteProperty(globalThis, "isSecureContext")
    }
  })

  it("nennt den ersten Grund, auch wenn beim Aufräumen ein Versprechen liegen bleibt", async () => {
    // Vitest meldet solche Versprechen selbst als Fehler, für diesen Test hört es weg.
    const others = process.listeners("unhandledRejection")
    process.removeAllListeners("unhandledRejection")
    try {
      await expect(withWebAudio(async () => {
        void Promise.reject(new Error("beim Aufräumen"))
        return new MISSING.AudioBufferSourceNode()
      })).rejects.toThrow("eigene Samples (AudioBufferSourceNode)")
      expect(process.listenerCount("unhandledRejection")).toBe(0)
    } finally {
      for (const other of others) process.on("unhandledRejection", other)
    }
  })

  it("beendet einen Render, auf den niemand mehr wartet", async () => {
    let left: Promise<unknown> = Promise.resolve()
    await withWebAudio(async () => { left = open(RATE * 3600).startRendering().catch((e: unknown) => e) })
    expect(await left).toMatchObject({ name: "AbortError" })
  })

  it("lehnt einen zweiten Render zur selben Zeit ab, danach geht es wieder", async () => {
    const first = withWebAudio(() => open(4800).startRendering())
    await expect(withWebAudio(async () => 1)).rejects.toThrow("läuft schon ein Render")
    expect((await first).length).toBe(4800)
    expect(await withWebAudio(async () => 2)).toBe(2)
  })

  it("fehlende Bausteine melden sich beim Anlegen", () => withWebAudio(async () => {
    for (const name of Object.keys(MISSING) as (keyof typeof MISSING)[]) {
      expect(globalThis[name].name).toBe(name)
      expect(() => new MISSING[name](open(1))).toThrow(`(${name}) kann der Render ohne Browser noch nicht`)
    }
  }))
})
