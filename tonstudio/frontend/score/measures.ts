// Schreibt die Takte einer Stimme der Partitur als MusicXML. Ein Tick ist eine `division`, so bleibt jede Dauer ganzzahlig. Reine Funktionen.
import { PPQ } from "../core/time"
import type { ScoreBar } from "./bars"
import { drawnHeads, voiceNumber, type DrawnHead } from "./heads"
import type { Mark } from "./marks"
import { spell, type Clef, type Tonality } from "./spelling"
import type { BarVoices, Entry } from "./voices"
import { el, leaf } from "./xml"

export interface Staff {
  clef: Clef
  bars: BarVoices[]
}

/** Triolen bekommen eine Klammer je Viertel: erste und letzte Note darunter */
function tupletEdges(entries: readonly Entry[]): Map<Entry, ("start" | "stop")[]> {
  const out = new Map<Entry, ("start" | "stop")[]>()
  let sum = 0
  for (const e of entries) {
    if (!e.triplet) continue
    const edges: ("start" | "stop")[] = sum === 0 ? ["start"] : []
    sum += e.length
    if (sum >= PPQ) { edges.push("stop"); sum = 0 }
    if (edges.length > 0) out.set(e, edges)
  }
  return out
}

/** Platz des Kopfs auf den Notenlinien. Schlagzeug hat keine Tonart. */
function placeXml({ pitch, drum }: DrawnHead, tonality: Tonality | null): string {
  if (drum) return el("unpitched", [leaf("display-step", drum.step), leaf("display-octave", drum.octave)])
  const { step, alter, octave } = spell(pitch, tonality!)
  return el("pitch", [leaf("step", step), alter === 0 ? "" : leaf("alter", alter), leaf("octave", octave)])
}

function entryXml(entry: Entry, voice: number, staff: string, stem: string, tonality: Tonality | null, edges: readonly ("start" | "stop")[], instrument?: (pitch: number) => string): string {
  const duration = leaf("duration", entry.length), number = leaf("voice", voice)
  if (entry.wholeBar) return el("note", [el("rest", "", { measure: "yes" }), duration, number, staff])
  const value = leaf("type", entry.name) + (entry.dot ? el("dot") : "")
  const triplet = entry.triplet ? el("time-modification", [leaf("actual-notes", 3), leaf("normal-notes", 2)]) : ""
  const tuplets = edges.map((type) => el("tuplet", "", { type, number: 1, bracket: type === "start" ? "yes" : undefined }))
  if (entry.heads.length === 0) return el("note", [el("rest"), duration, number, value, triplet, staff, tuplets.length > 0 ? el("notations", tuplets) : ""], { "print-object": entry.hidden ? "no" : undefined })
  // In der Datei hat jeder Klang seine Note, sonst fehlte dort der zweite von zweien auf derselben Linie.
  return drawnHeads(entry, tonality === null, instrument !== undefined).map((head, i) => {
    const { tieIn, tieOut, drum } = head, shape = !drum || drum.head === "normal" ? "" : leaf("notehead", drum.head)
    const ties = [tieIn && "stop", tieOut && "start"].filter((x): x is string => x !== false)
    const notations = [...ties.map((type) => el("tied", "", { type })), ...(i === 0 ? tuplets : [])]
    return el("note", [
      i > 0 ? el("chord") : "", placeXml(head, tonality), duration, ties.map((type) => el("tie", "", { type })).join(""), instrument ? el("instrument", "", { id: instrument(head.pitch) }) : "", number, value, triplet, entry.stem ? leaf("stem", entry.stem) : stem, shape, staff, notations.length > 0 ? el("notations", notations) : "",
    ])
  }).join("")
}

/** Marken stehen vor der Note, die an ihrer Stelle klingt oder zuletzt begonnen hat. */
function marksBefore(marks: readonly Mark[], entry: Entry): string {
  return marks.filter((m) => m.at >= entry.at && m.at < entry.at + entry.length).map((m) => m.xml(m.at - entry.at)).join("")
}

/** `first`: erster Takt eines Blatts. Die Bibliothek braucht dort alle Angaben, eine unveränderte Taktart steht aber nicht noch einmal da. */
function attributesXml(bar: ScoreBar, before: ScoreBar | undefined, first: boolean, staves: readonly Staff[], tonality: Tonality | null): string {
  const changed = !before || before.num !== bar.num || before.den !== bar.den
  const time = changed || first ? el("time", [leaf("beats", bar.num), leaf("beat-type", bar.den)], { "print-object": changed ? undefined : "no" }) : ""
  if (!first) return time === "" ? "" : el("attributes", time)
  const many = staves.length > 1
  return el("attributes", [
    leaf("divisions", PPQ), tonality ? el("key", [leaf("fifths", tonality.fifths), leaf("mode", tonality.minor ? "minor" : "major")]) : "", time, many ? leaf("staves", staves.length) : "",
    ...staves.map(({ clef: { sign, line, octave } }, i) => el("clef", [leaf("sign", sign), sign === "percussion" ? "" : leaf("line", line), octave === 0 ? "" : leaf("clef-octave-change", octave)], { number: many ? i + 1 : undefined })),
  ])
}

export interface MeasureOptions {
  from?: number
  to?: number
  /** Takt mit dem Schlussstrich, `null`: keiner */
  last?: number | null
  /** Kennung des Klangs, nur in der Datei und nur beim Schlagzeug */
  instrument?: (pitch: number) => string
}
const FINAL = el("barline", leaf("bar-style", "light-heavy"), { location: "right" })

/** Takte `from` bis vor `to` eines Instruments. `tonality` ist `null` beim Schlagzeug, `marks` leer außer beim obersten Instrument. */
export function measuresXml(bars: readonly ScoreBar[], staves: readonly Staff[], tonality: Tonality | null, marks: readonly Mark[][], { from = 0, to = bars.length, last = null, instrument }: MeasureOptions = {}): string {
  return bars.slice(from, to).map((bar, k) => {
    const i = from + k, parts = [attributesXml(bar, bars[i - 1], k === 0, staves, tonality)]
    staves.forEach(({ bars: written }, s) => {
      const voices = written[i], staff = staves.length > 1 ? leaf("staff", s + 1) : ""
      voices.forEach((entries, v) => {
        // Jede weitere Stimme beginnt wieder am Taktstrich.
        if (s > 0 || v > 0) parts.push(el("backup", leaf("duration", bar.length)))
        const edges = tupletEdges(entries), stem = voices.length > 1 ? leaf("stem", v === 0 ? "up" : "down") : ""
        for (const e of entries) {
          if (s === 0 && v === 0 && marks[i]?.length) parts.push(marksBefore(marks[i], e))
          parts.push(entryXml(e, voiceNumber(s, v), staff, stem, tonality, edges.get(e) ?? [], instrument))
        }
      })
    })
    if (i === last) parts.push(FINAL)
    return el("measure", parts, { number: bar.number })
  }).join("")
}
