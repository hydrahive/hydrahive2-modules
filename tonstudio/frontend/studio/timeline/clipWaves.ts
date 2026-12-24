// Wellenformen der Audio-Clips. Sie entstehen einmal je Datei aus dem Klang, den auch die Wiedergabe benutzt.
import { EngineError } from "../../engine/errors"
import type { Song } from "../../types"
import { waveLevels, type WaveLevels } from "../beat/waveData"
import { sampleRate } from "../player"
import { samplesFor } from "../samples"

/** `large`: Die Datei passt nicht in die Grenzen, siehe `sample_too_large`. */
export type WaveState = { state: "loading" | "missing" | "large" } | { state: "ready"; wave: WaveLevels }
export const LOADING: WaveState = { state: "loading" }

let project = ""
const waves = new Map<string, WaveState>()
const busy = new Set<string>()
const listeners = new Set<() => void>()
export const watchWaves = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const clipWave = (source: string): WaveState => waves.get(source) ?? LOADING

/** Dateien der Audio-Clips, ohne die Loops auf den Plätzen */
export const clipSources = (song: Song): string[] => [...new Set(song.tracks.flatMap((t) => (t.kind === "audio" ? t.clips.map((c) => c.source_rel) : [])))]

/** Lädt und rechnet, was noch fehlt. Mehrfach aufrufen kostet nichts, eine fehlende Datei bekommt nach dem nächsten Abspielen eine neue Chance. */
export function loadWaves(projectId: string, sources: readonly string[]): void {
  if (project !== projectId) {
    project = projectId
    waves.clear()
    busy.clear()
  }
  const wanted = sources.filter((s) => clipWave(s).state !== "ready" && !busy.has(s))
  if (wanted.length === 0) return
  const rate = sampleRate()
  // Vor dem ersten Klick ist die Abtastrate unbekannt. Mit einer geratenen läge jede Datei zweimal im Speicher.
  if (rate === 0) return document.addEventListener("click", () => loadWaves(projectId, sources), { once: true })
  for (const source of wanted) void read(projectId, source, rate)
}

async function read(projectId: string, source: string, rate: number): Promise<void> {
  busy.add(source)
  const samples = samplesFor(projectId, rate)
  const error = await samples.load({ tracks: [{ kind: "audio", clips: [{ source_rel: source }] }] } as unknown as Song)
  const buffer = samples.get(source)
  const next: WaveState = buffer ? { state: "ready", wave: await waveLevels(buffer) } : { state: error instanceof EngineError && error.code === "sample_too_large" ? "large" : "missing" }
  if (project !== projectId) return
  busy.delete(source)
  waves.set(source, next)
  listeners.forEach((fn) => fn())
}
