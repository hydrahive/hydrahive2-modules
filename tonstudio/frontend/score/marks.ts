// Was über den Noten steht: Akkordsymbole, Tempo und Abschnitte. Jede Marke kennt ihre Stelle auf dem Blatt und ihr fertiges XML.
// Reine Funktionen.
import { NO_CHORD } from "../edit/arrange"
import { parseChord, type Quality } from "../edit/chordNames"
import type { Section, Song } from "../types"
import { barIndex, toSheet, type ScoreBar } from "./bars"
import { rootParts } from "./spelling"
import { el, leaf } from "./xml"

export interface Mark {
  /** Ticks ab dem Taktstrich */
  at: number
  /** `offset`: Abstand zur Note, vor der die Marke steht */
  xml(offset: number): string
}

const KINDS: Record<Quality, string> = {
  "": "major", m: "minor", 7: "dominant", maj7: "major-seventh", m7: "minor-seventh", dim: "diminished", aug: "augmented", sus2: "suspended-second", sus4: "suspended-fourth", 6: "major-sixth", 9: "dominant-ninth",
}
const shift = (offset: number) => (offset > 0 ? leaf("offset", offset) : "")
const direction = (inner: string, offset: number, sound = "") => el("direction", [el("direction-type", inner), shift(offset), sound], { placement: "above" })

function chordXml(name: string, offset: number): string {
  const chord = parseChord(name)
  // Unbekannte Namen gehen als Text ins Blatt, statt zu verschwinden.
  if (!chord) return name === NO_CHORD ? el("harmony", [el("root", leaf("root-step", "C", { text: "" })), leaf("kind", "none", { text: NO_CHORD }), shift(offset)]) : direction(leaf("words", name), offset)
  const part = (tag: "root" | "bass", note: string) => { const { step, alter } = rootParts(note); return el(tag, [leaf(`${tag}-step`, step), alter === 0 ? "" : leaf(`${tag}-alter`, alter)]) }
  return el("harmony", [part("root", chord.root), leaf("kind", KINDS[chord.quality], { text: chord.quality }), chord.bass ? part("bass", chord.bass) : "", shift(offset)])
}

/** Marken je Takt, nach Stelle geordnet. `sectionName` gibt Abschnitten ohne Namen einen. */
export function songMarks(song: Song, bars: readonly ScoreBar[], sectionName: (section: Section) => string): Mark[][] {
  const out: Mark[][] = bars.map(() => []), last = bars[bars.length - 1].end
  const add = (tick: number, xml: Mark["xml"]) => {
    if (tick >= last) return
    const index = barIndex(bars, tick), { at, length } = bars[index]
    out[index].push({ at: Math.min(length - 1, toSheet(bars, tick) - at), xml })
  }
  for (const s of song.sections) add(s.tick_start, (offset) => direction(leaf("rehearsal", sectionName(s)), offset))
  // Eingespielte Tempokarten haben Tausende Punkte: Je Takt steht höchstens eine Angabe da, und nur, wenn sie sich ändert.
  let shown = "", seen = -1
  for (const { tick, bpm, ramp } of song.tempo_map) {
    const index = barIndex(bars, tick), text = `${Math.round(bpm)}${ramp ? " ramp" : ""}`
    if (index === seen || text === shown) continue
    [shown, seen] = [text, index]
    add(tick, (offset) => direction(el("metronome", [leaf("beat-unit", "quarter"), leaf("per-minute", Math.round(bpm))]), offset, el("sound", "", { tempo: Math.round(bpm * 100) / 100 })))
  }
  for (const { tick, name } of song.chords) add(tick, (offset) => chordXml(name, offset))
  for (const list of out) list.sort((a, b) => a.at - b.at)
  return out
}
