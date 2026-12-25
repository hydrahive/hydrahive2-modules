// Gemeinsame Prüffälle mit dem Server (backend/sounding.py): Agenten müssen dieselben Noten lesen, die hier klingen. Neu erzeugen mit
// SOUNDING_OUT=<Pfad zu tests/sounding_cases.json>.
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import type { MidiTrack, Note, Pattern, SignaturePoint, TempoPoint } from "../types"
import { barAt, barStart } from "./bars"
import { Budget, placeTrack } from "./place"
import { seededRandom } from "./random"
import { tempoClock } from "./time"

interface Case {
  name: string
  signature_map: SignaturePoint[]
  tempo_map: TempoPoint[]
  patterns: Record<string, Pattern>
  track: MidiTrack
  /** Anfang, Ende, Tonhöhe, Anschlag, geschriebene Tonhöhe, Takt, Schlag, Tick */
  notes: number[][]
  bars: number[]
  seconds: number[]
}

function expected({ signature_map, tempo_map, patterns, track }: Omit<Case, "notes" | "bars" | "seconds">) {
  const notes = placeTrack(patterns, track, new Budget()).notes.map(({ start, end, pitch, velocity, written }) => {
    const { bar, beat, tick } = barAt(signature_map, start)
    return [start, end, pitch, velocity, written, bar, beat, tick]
  })
  const clock = tempoClock(tempo_map)
  return {
    notes: notes.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1] || a[3] - b[3] || a[4] - b[4]),
    bars: [1, 2, 3, 5, 9, 17].map((bar) => barStart(signature_map, bar)), seconds: [0, 700, 1920, 5000, 12_345].map((tick) => Number(clock.toSeconds(tick).toFixed(6))),
  }
}

function randomCase(seed: number): Case {
  const r = seededRandom(seed), int = (low: number, high: number) => low + Math.floor(r() * (high - low + 1)), drums = seed % 4 === 3
  const patterns = Object.fromEntries(["p1", "p2"].map((id, k) => {
    const length = [1920, 1440, 700, 480][(seed + k) % 4]
    const notes = Array.from({ length: int(2, 7) }, (): Note => {
      const plain = [int(0, length + 40), int(1, 900), drums ? int(35, 51) : int(20, 110), int(1, 127)] as const
      return r() < 0.25 ? [...plain, { s: int(-150, 150) }] : [...plain]
    })
    const rows = seed % 5 === 2 ? { [notes[0][2]]: seed % 2 ? { mute: true } : { solo: true } } : undefined
    return [id, { name: "", kind: drums ? "drums" : "notes", length, grid: { steps: 16, swing: 0, ...(rows && { rows }) }, notes, events: [] }]
  })) as unknown as Record<string, Pattern>
  let at = int(0, 3) * 240
  const parts = Array.from({ length: int(1, 4) }, (_, i) => {
    const part = { id: `b${i}`, pattern_id: r() < 0.6 ? "p1" : "p2", tick_start: at, length: int(200, 4000), offset: r() < 0.5 ? 0 : int(1, 3000), mute: r() < 0.2 }
    at += r() < 0.8 ? part.length + int(0, 2) * 240 : 300
    return part
  })
  const track = {
    id: "t1", kind: "midi", name: "", transpose: [0, 0, 5, -12, 24][seed % 5], velocity_offset: [0, 20, -30][seed % 3], delay_ms: 0, parts,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums, drum_map: "gm" },
  } as unknown as MidiTrack
  const song = {
    name: `Zufall ${seed}`, patterns, track, signature_map: [{ tick: 0, num: [4, 3, 6, 7][seed % 4], den: [4, 4, 8, 8][seed % 4] }, ...(seed % 3 ? [{ tick: int(1, 6000), num: 5, den: 4 }] : []), ...(seed % 6 === 1 ? [{ tick: 9000, num: 2, den: 2 }] : [])] as SignaturePoint[],
    tempo_map: [{ tick: 0, bpm: 90 + seed, ...(seed % 2 ? { ramp: true } : {}) }, { tick: 3000, bpm: 140 }] as TempoPoint[],
  }
  return { ...song, ...expected(song) }
}

const FILE = join(__dirname, "../../tests/sounding_cases.json")
it("klingende Noten, Takte und Zeiten wie in der gemeinsamen Prüfdatei", () => {
  const out = process.env.SOUNDING_OUT
  if (out) writeFileSync(out, `[\n${Array.from({ length: 36 }, (_, seed) => JSON.stringify(randomCase(seed))).join(",\n")}\n]\n`)
  const cases = JSON.parse(readFileSync(out ?? FILE, "utf8")) as Case[]
  expect(cases.length).toBe(36); expect(cases.reduce((n, c) => n + c.notes.length, 0)).toBeGreaterThan(300)
  for (const { notes, bars, seconds, ...song } of cases) expect(expected(song), song.name).toEqual({ notes, bars, seconds })
})
