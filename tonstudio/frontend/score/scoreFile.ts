// Die Partitur als Datei für andere Notenprogramme (MusicXML 4.0). Das Blatt im Studio braucht diese Angaben nicht. Reine Funktionen.
import type { MidiTrack } from "../types"
import type { ScoreBar } from "./bars"
import { drawnHeads } from "./heads"
import { channelOf, instrumentId, instrumentsXml } from "./instruments"
import type { Mark } from "./marks"
import { measuresXml, type Staff } from "./measures"
import type { Tonality } from "./spelling"
import { el, leaf } from "./xml"

export interface WrittenPart {
  track: MidiTrack
  name: string
  staves: Staff[]
  /** `null`: Schlagzeug */
  tonality: Tonality | null
  marks: readonly Mark[][]
}
export interface FileInfo {
  software: string
  /** JJJJ-MM-TT */
  date: string
  copyright?: string | null
  drumName: (pitch: number) => string
}

/** Das Format kennt keine Oktave unter 0. Die zwölf tiefsten Töne, die kaum ein Instrument hat, stehen in der Datei höher. Das His in Cis-Dur zählt sogar zur Oktave −2. */
const TOO_LOW = /<octave>-\d+<\/octave>/g, LOWEST = leaf("octave", 0)
const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
`

/** Schlagzeugklänge, die in den Noten vorkommen */
const drumPitches = (staves: readonly Staff[]): number[] =>
  [...new Set(staves.flatMap((s) => s.bars.flatMap((voices) => voices.flatMap((entries) => entries.flatMap((e) => drawnHeads(e, true, true).map((h) => h.pitch))))))].sort((a, b) => a - b)

/** Tonhöhen stehen klingend da, das Transponieren der Spur ist schon eingerechnet. Darum braucht die Datei kein `transpose`. */
export function scoreFile(title: string, bars: readonly ScoreBar[], parts: readonly WrittenPart[], last: number | null, { software, date, copyright, drumName }: FileInfo): string {
  let pitched = 0
  const list = parts.map(({ track: { instrument }, name, staves }, i) => {
    const { drums } = instrument, channel = channelOf(drums, drums ? 0 : pitched++)
    return el("score-part", [leaf("part-name", name), instrumentsXml(i, name, instrument, channel, drums ? drumPitches(staves) : null, drumName)], { id: `P${i + 1}` })
  })
  const body = parts.map(({ staves, tonality, marks }, i) =>
    el("part", measuresXml(bars, staves, tonality, marks, { last, instrument: tonality ? undefined : (pitch) => instrumentId(i, pitch) }).replaceAll(TOO_LOW, LOWEST), { id: `P${i + 1}` }))
  const encoding = el("encoding", [leaf("software", software), leaf("encoding-date", date)])
  return HEAD + el("score-partwise", [
    el("work", leaf("work-title", title)), el("identification", [copyright ? leaf("rights", copyright) : "", encoding]), el("part-list", list), ...body,
  ], { version: "4.0" })
}
