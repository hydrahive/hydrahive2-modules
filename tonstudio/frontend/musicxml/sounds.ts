// Stimmenliste einer MusicXML-Datei: Name und Klänge je Stimme. Reine Funktionen.
import { DRUM_LINES } from "../score/drums"
import { child, childrenOf, textIn, type XmlNode } from "./xmlRead"
import { wholeOf } from "./values"

export interface PartInfo {
  id: string
  name: string
  drums: boolean
  /** Ab 0. `null`: keine Angabe */
  program: number | null
  /** Banknummer wie im Song: CC 0 plus 128-mal CC 32 */
  bank: number
  /** Klang je Kennung, nur beim Schlagzeug */
  pitches: ReadonlyMap<string, number>
  /** Weitere Programme derselben Stimme, die nicht mitkommen */
  extra: number
}

const DRUM_CHANNEL = 10
/** In der Datei steht erst CC 0, dann CC 32, gezählt ab 1. Gegenstück zu `fileBank` in score/instruments.ts. */
export const songBank = (bank: number): number => ((bank - 1) >> 7) + (((bank - 1) & 127) << 7)

export function readPartList(root: XmlNode): Map<string, PartInfo> {
  const out = new Map<string, PartInfo>()
  for (const part of childrenOf(child(root, "part-list"), "score-part")) {
    const id = part.attributes.get("id") ?? "", midi = childrenOf(part, "midi-instrument"), pitches = new Map<string, number>(), programs = new Set<number>()
    for (const m of midi) {
      const pitch = wholeOf(textIn(m, "midi-unpitched"), 1, 128), program = wholeOf(textIn(m, "midi-program"), 1, 128)
      if (pitch !== null) pitches.set(m.attributes.get("id") ?? "", pitch - 1)
      if (program !== null) programs.add(program - 1)
    }
    const drums = pitches.size > 0 || midi.some((m) => wholeOf(textIn(m, "midi-channel"), 1, 16) === DRUM_CHANNEL)
    const bank = wholeOf(textIn(midi[0], "midi-bank"), 1, 16_384)
    out.set(id, { id, name: textIn(part, "part-name"), drums, program: [...programs][0] ?? null, bank: bank === null || drums ? 0 : songBank(bank), pitches, extra: drums ? 0 : Math.max(0, programs.size - 1) })
  }
  return out
}

/** Klang einer Schlagzeugnote ohne eigene Angabe, nach ihrem Platz auf den Linien (wie score/drums.ts) */
const LINES: ReadonlyMap<string, number> = new Map(DRUM_LINES.map(({ pitch, step, octave }) => [`${step}${octave}`, pitch]))
export const drumAt = (step: string, octave: string): number | null => LINES.get(step + octave) ?? null
