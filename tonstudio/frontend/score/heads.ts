// Notenköpfe auf dem Blatt und die gespeicherten Noten dahinter. Der gezeichnete Kopf und der gerechnete finden über eine Kennung
// zueinander, die sich aus dem Platz auf dem Blatt ergibt. Reine Funktionen.
import { drumPlace, type DrumPlace } from "./drums"
import { joinSources, type Source } from "./smooth"
import type { Letter } from "./spelling"
import type { BarVoices, Entry } from "./voices"

/** Ein Kopf, wie er gezeichnet wird. Beim Schlagzeug kann er für mehrere Klänge stehen. */
export interface DrawnHead {
  /** Klingende Tonhöhe, beim Schlagzeug die des ersten Klangs */
  pitch: number
  /** Nur beim Schlagzeug: Linie und Form */
  drum?: DrumPlace
  tieIn: boolean
  tieOut: boolean
  sources: readonly Source[]
}
/** Ein Kopf und wo er im Song steht */
export interface ScoreHead extends DrawnHead {
  trackId: string
  /** Platz des Takts im Song ab 0 */
  bar: number
  /** Ticks ab Taktanfang, auf dem Blatt gezählt */
  at: number
}

const NATURAL: Record<Letter, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
/** Tonhöhe, die an dieser Stelle der Notenlinien stünde. Beim Schlagzeug klingt dort etwas anderes. */
const written = ({ pitch, drum }: DrawnHead): number => (drum ? NATURAL[drum.step] + (drum.octave + 1) * 12 : pitch)

/** Köpfe, die auf dem Blatt an derselben Stelle stünden, etwa zwei Bassdrums, nur einmal. `every`: jeder Klang für sich, für die Datei */
export function drawnHeads({ heads }: Entry, drums: boolean, every = false): DrawnHead[] {
  if (!drums) return heads.map(({ pitch, tieIn, tieOut, sources = [] }) => ({ pitch, tieIn, tieOut, sources }))
  const seen = new Map<string, DrawnHead>()
  for (const { pitch, sources = [] } of heads) {
    const drum = drumPlace(pitch), name = every ? `${pitch}` : drum.step + drum.octave + drum.head, there = seen.get(name)
    if (there) there.sources = joinSources(there.sources, sources)
    else seen.set(name, { pitch, drum, tieIn: false, tieOut: false, sources })
  }
  return [...seen.values()]
}

/** Nummer der Stimme im MusicXML: vier je System eines Instruments */
export const voiceNumber = (staff: number, voice: number): number => staff * 4 + voice + 1

/** Vergibt Kennungen für ein Blatt. `bar` zählt ab dessen erstem Takt, `row` über alle Systeme. Zwei Köpfe am selben Platz zählen durch. */
export function headIds(): (bar: number, row: number, voice: number, at: number, pitch: number) => string {
  const used = new Map<string, number>()
  return (bar, row, voice, at, pitch) => {
    const place = `${bar}/${row}/${voice}/${at}/${pitch}`, nth = used.get(place) ?? 0
    used.set(place, nth + 1)
    return `${place}/${nth}`
  }
}

/** Ein Instrument der Partitur: seine Systeme mit allen Takten */
export interface HeadPart {
  trackId: string
  drums: boolean
  staves: readonly { bars: readonly BarVoices[] }[]
}

/** Alle Köpfe der Takte `from` bis vor `to` nach Kennung */
export function headsOnPage(parts: readonly HeadPart[], from: number, to: number): Map<string, ScoreHead> {
  const out = new Map<string, ScoreHead>(), idOf = headIds()
  let row = 0
  for (const { trackId, drums, staves } of parts) {
    staves.forEach(({ bars }, s) => {
      for (let bar = from; bar < to; bar++) {
        bars[bar].forEach((entries, v) => {
          for (const entry of entries) {
            for (const head of drawnHeads(entry, drums)) out.set(idOf(bar - from, row, voiceNumber(s, v), entry.at, written(head)), { ...head, trackId, bar, at: entry.at })
          }
        })
      }
      row++
    })
  }
  return out
}

/** Mitte eines Kopfs auf dem Papier, in Pixeln */
export interface HeadSpot {
  id: string
  x: number
  y: number
}
/** Kopf, den ein Klick meint: der nächste, höchstens `wide` Pixel daneben und `high` darüber oder darunter. `null`: Dort ist keiner. */
export function headNear<T extends HeadSpot>(heads: readonly T[], x: number, y: number, wide: number, high: number): T | null {
  let best: T | null = null, least = 1
  for (const head of heads) {
    const far = ((head.x - x) / wide) ** 2 + ((head.y - y) / high) ** 2
    if (far <= least) [best, least] = [head, far]
  }
  return best
}
