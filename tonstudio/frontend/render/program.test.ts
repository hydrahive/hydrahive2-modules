import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AudioBuffer } from "./audio/buffer"
import { CHUNK_FRAMES, readBank, readSound, writeSound } from "./files"
import { MAX_JOB_BYTES } from "./job"
import { answer, type Answer } from "./program"
import { audioTrack, clip, job, midiTrack, RATE, SECRET, song } from "./testJob"

// Wie im Bündel: Die Pfade kommen aus dem Auftrag.
vi.mock("../workletUrl", () => import("./workletPaths"))

let dir = ""
const open: number[] = []
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "hh-render-")) })
afterEach(() => {
  for (const fd of open.splice(0)) closeSync(fd)
  rmSync(dir, { recursive: true })
})
/** Offene Datei mit diesem Inhalt */
function holding(content: Float32Array | Uint8Array): number {
  const path = join(dir, `${open.length}`)
  writeFileSync(path, content)
  open.push(openSync(path, "r"))
  return open[open.length - 1]
}
function target(): { fd: number; values: () => Float32Array } {
  const path = join(dir, "out")
  open.push(openSync(path, "w"))
  return { fd: open[open.length - 1], values: () => new Float32Array(new Uint8Array(readFileSync(path)).buffer) }
}
const tone = (frames: number) => Float32Array.from({ length: frames }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE))
async function run(order: object | string): Promise<Answer> {
  const bytes = Buffer.from(typeof order === "string" ? order : JSON.stringify(order))
  const result = await answer((async function* () { yield bytes.subarray(0, 10); yield bytes.subarray(10) })())
  expect(JSON.stringify(result)).not.toMatch(/Geheim|Liedzeile|\/tmp|hh-render/)
  return result
}
const sounds = (fd: number, frames = RATE / 2) => ({ [SECRET]: { fd, frames, channels: 1 } })

describe("Dateien", () => {
  it("schreibt in Stücken vollständig, verschränkt und mit Spitzenpegel", () => {
    const frames = 2 * CHUNK_FRAMES + 77, sound = new AudioBuffer({ length: frames, sampleRate: RATE, numberOfChannels: 2 }), out = target()
    sound.getChannelData(0).forEach((_, i, side) => { side[i] = i / frames })
    sound.getChannelData(1)[frames - 1] = -1.5
    expect(writeSound(out.fd, sound)).toBe(1.5)
    const values = out.values(), left = sound.getChannelData(0)
    expect(values.length).toBe(2 * frames)
    for (const i of [0, 1, CHUNK_FRAMES - 1, CHUNK_FRAMES, 2 * CHUNK_FRAMES, frames - 1]) expect(values[2 * i]).toBe(left[i])
    expect([values[2 * frames - 1], values[2 * frames - 3]]).toEqual([-1.5, 0])
  })

  it("liest einen Klang in Stücken und trennt die Seiten", () => {
    const frames = CHUNK_FRAMES + 5, fd = holding(Float32Array.from({ length: 2 * frames }, (_, i) => (i % 2 ? -i : i)))
    const sound = readSound({ fd, frames, channels: 2 }, RATE, "x")
    expect([sound.getChannelData(0)[frames - 1], sound.getChannelData(1)[frames - 1], sound.sampleRate]).toEqual([2 * frames - 2, 1 - 2 * frames, RATE])
  })

  it("falsche Länge, ungültige Werte und geschlossene Dateien fallen auf", () => {
    expect(() => readSound({ fd: holding(tone(10)), frames: 11, channels: 1 }, RATE, "x")).toThrow("sound_unreadable (x)")
    expect(() => readSound({ fd: holding(Float32Array.of(0, NaN)), frames: 2, channels: 1 }, RATE, "x")).toThrow("sound_unreadable (x)")
    expect(() => readBank(holding(new Uint8Array(0)), "x")).toThrow("bank_unreadable (x)")
    expect(() => readBank(60000, "x")).toThrow("bank_unreadable (x)")
    expect(() => writeSound(60000, new AudioBuffer({ length: 1, sampleRate: RATE, numberOfChannels: 2 }))).toThrow("output_failed")
  })
})

describe("Programm", () => {
  it("rechnet einen Clip und lässt Stilles nicht weg", async () => {
    const out = target(), result = await run(job({ to: 0.6, output: out.fd, sounds: sounds(holding(tone(RATE / 2))) }))
    expect(result).toMatchObject({ ok: true, frames: 0.6 * RATE })
    const values = out.values(), peak = values.reduce((a, v) => Math.max(a, Math.abs(v)), 0)
    expect(values.length).toBe(1.2 * RATE)
    expect(result.ok && result.peak).toBe(peak)
    expect(peak).toBeGreaterThan(0.3)
    expect(values.slice(1.1 * RATE).every((v) => v === 0)).toBe(true)
  })

  it("dehnt einen Clip mit eigenem Tempo, die Tonhöhe bleibt", async () => {
    const out = target(), order = job({ to: 1, output: out.fd, sounds: sounds(holding(tone(RATE / 2))), song: song([audioTrack([clip({ tempo: 0.5 })])]) })
    expect(await run(order)).toMatchObject({ ok: true, frames: RATE })
    const left = out.values().filter((_, i) => i % 2 === 0).slice(0.2 * RATE, 0.8 * RATE)
    // Nulldurchgänge nach oben je Sekunde
    const rises = left.reduce((n, v, i) => n + (i > 0 && left[i - 1] < 0 && v >= 0 ? 1 : 0), 0)
    expect(rises / 0.6).toBeGreaterThan(435)
    expect(rises / 0.6).toBeLessThan(445)
  })

  it("nennt Code und Stelle, wenn etwas fehlt oder unlesbar ist", async () => {
    const out = target()
    expect(await run("{")).toEqual({ ok: false, error: "job_invalid" })
    expect(await run(" ".repeat(MAX_JOB_BYTES + 1))).toEqual({ ok: false, error: "job_too_large" })
    expect(await run(job({ output: out.fd, sounds: sounds(holding(tone(10))) }))).toEqual({ ok: false, error: "sound_unreadable", at: "song.tracks[0].clips[0]" })
    const bank = (fd: number) => job({ output: out.fd, song: song([midiTrack()]), banks: { builtin: fd }, sounds: {} })
    expect(await run(bank(60000))).toEqual({ ok: false, error: "bank_unreadable", at: "song.tracks[0].instrument" })
    expect(out.values().length).toBe(0)
  })

  it("eine fehlende Worklet-Datei verrät ihren Pfad nicht", async () => {
    const worklets = { ...job().worklets, dynamics: "/tmp/Geheim.js" }
    expect(await run(job({ output: target().fd, sounds: sounds(holding(tone(RATE / 2))), worklets }))).toEqual({ ok: false, error: "worklet_failed" })
  })
})
