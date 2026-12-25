import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AudioBuffer } from "./audio/buffer"
import { CHUNK_FRAMES, readBank, readSound, writeSound } from "./files"
import { MAX_JOB_BYTES } from "./job"
import { answer, type Answer } from "./program"
import { audioTrack, clip, job, lyricsProposal, midiTrack, mixProposal, pattern, RATE, SECRET, song } from "./testJob"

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
  it("rechnet einen Taktbereich genau so lang wie die Takte, auch über das Ende des Clips hinaus", async () => {
    const out = target(), result = await run(job({ range: { from_tick: 240, to_tick: 576 }, output: out.fd, sounds: sounds(holding(tone(RATE / 2))) }))
    // 336 Ticks bei 120 BPM sind 0,35 s, der Clip klingt davon noch 0,25 s.
    expect(result).toMatchObject({ ok: true, frames: 0.35 * RATE, seconds: 0.35, silent: false })
    const values = out.values(), peak = values.reduce((a, v) => Math.max(a, Math.abs(v)), 0)
    expect(values.length).toBe(0.7 * RATE)
    expect(result.ok && result.peak).toBe(peak)
    expect(peak).toBeGreaterThan(0.3)
    expect(values.slice(0.52 * RATE).every((v) => v === 0)).toBe(true)
  })

  it("beim ganzen Song fällt die Stille am Ende weg", async () => {
    const out = target(), result = await run(job({ range: "song", output: out.fd, sounds: sounds(holding(tone(RATE / 2))) }))
    expect(result).toMatchObject({ ok: true, silent: false })
    expect(result.ok && Math.abs(result.seconds - 0.5)).toBeLessThan(0.02)
    expect(out.values().length).toBe(2 * (result.ok ? result.frames : 0))
  })

  it("mit Limiter beginnt ein Bereich nicht mit einer Lücke", async () => {
    const limited = { ...song([audioTrack()]), master: { gain_db: 0, loudness_lufs: -14, limiter: { on: true, ceiling_db: -1, release_ms: 100 } } }
    const plain = target()
    await run(job({ output: plain.fd, sounds: sounds(holding(tone(RATE / 2))) }))
    const before = plain.values(), out = target()
    expect(await run(job({ song: limited, output: out.fd, sounds: sounds(holding(tone(RATE / 2))) }))).toMatchObject({ frames: RATE / 2 })
    const after = out.values()
    // Leiser als die Obergrenze lässt er alles, wie es ist.
    for (const i of [100, 5000, 40000, 47000]) expect(after[i]).toBeCloseTo(before[i], 6)
  })

  it("sagt, wenn nichts zu hören ist", async () => {
    const quiet = { ...song([audioTrack()]), master: { gain_db: -60, loudness_lufs: -14 } }, order = { range: { from_tick: 0, to_tick: 240 }, output: target().fd }
    expect(await run(job({ ...order, song: song([{ ...audioTrack(), mute: true }]), sounds: {} }))).toEqual({ ok: true, frames: RATE / 4, seconds: 0.25, peak: 0, silent: true })
    const faint = Float32Array.from(tone(RATE / 2), (v) => v / 10)
    expect(await run(job({ ...order, song: quiet, sounds: sounds(holding(faint)) }))).toMatchObject({ ok: true, silent: true })
  })

  it("rechnet mit dem Vorschlag, der Song im Auftrag bleibt", async () => {
    const levels: number[] = []
    for (const proposal of [undefined, mixProposal([{ kind: "master", id: null, values: { gain_db: { before: 0, after: -20 } } }])]) {
      const result = await run(job({ proposal, output: target().fd, sounds: sounds(holding(tone(RATE / 2))) }))
      levels.push(result.ok ? result.peak : NaN)
    }
    expect(levels[1] / levels[0]).toBeCloseTo(0.1, 4)
    expect(await run(job({ proposal: lyricsProposal(), output: target().fd }))).toEqual({ ok: false, error: "job_invalid", at: "proposal.kind" })
  })

  it("dehnt einen Clip mit eigenem Tempo, die Tonhöhe bleibt", async () => {
    const out = target(), order = job({ range: { from_tick: 0, to_tick: 960 }, output: out.fd, sounds: sounds(holding(tone(RATE / 2))), song: song([audioTrack([clip({ tempo: 0.5 })])]) })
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
    const bank = (fd: number) => job({ output: out.fd, song: { ...song([midiTrack("builtin", { parts: [{ id: "b", pattern_id: "p", tick_start: 0, length: 1920, offset: 0, mute: false }] })]), patterns: { p: pattern() } }, banks: { builtin: fd }, sounds: {} })
    expect(await run(bank(60000))).toEqual({ ok: false, error: "bank_unreadable", at: "song.tracks[0].instrument" })
    expect(out.values().length).toBe(0)
  })

  it("eine fehlende Worklet-Datei verrät ihren Pfad nicht", async () => {
    const worklets = { ...job().worklets, dynamics: "/tmp/Geheim.js" }
    expect(await run(job({ output: target().fd, sounds: sounds(holding(tone(RATE / 2))), worklets }))).toEqual({ ok: false, error: "worklet_failed" })
  })
})
