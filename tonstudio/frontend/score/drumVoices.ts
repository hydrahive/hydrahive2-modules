// Schlagzeug in zwei Stimmen, wie man es gewohnt ist: Becken und Hi-Hat mit dem Hals nach oben, Trommeln und Pedal nach unten.
// Reine Funktionen.
import type { ScoreBar } from "./bars"
import { drumHits, drumPlace } from "./drums"
import type { ScoreNote } from "./smooth"
import type { TripletRange } from "./values"
import { writeStaff, type BarVoices, type Entry } from "./voices"

/** Kreuze und Rauten kommen nach oben. Ausnahmen: der Schlag auf den Rand der Snare (37) und die getretene Hi-Hat (44) */
const isUpper = (pitch: number): boolean => pitch !== 37 && pitch !== 44 && drumPlace(pitch).head !== "normal"

const isRest = (e: Entry) => e.heads.length === 0
const touches = (a: Entry, b: Entry) => a.at < b.at + b.length && b.at < a.at + a.length
/** Blendet die Pausen aus, neben denen in der anderen Stimme etwas steht. Sie bleiben im Takt, damit er voll ist. */
const hideRests = (voice: readonly Entry[], other: readonly Entry[]): Entry[] =>
  voice.map((e) => (isRest(e) && other.some((o) => !o.hidden && touches(e, o)) ? { ...e, hidden: true } : e))

/** `notes` kommt aus `fitNotes`, zählt also auf dem Blatt. Ein Takt mit nur einer Art hat eine Stimme. */
export function writeDrums(notes: readonly ScoreNote[], bars: readonly ScoreBar[], triplets: readonly TripletRange[][]): BarVoices[] {
  const voiceOf = (upper: boolean, stem: "up" | "down") =>
    writeStaff(drumHits(notes.filter((n) => isUpper(n.pitch) === upper), bars, triplets), bars, triplets).map(([voice]) => voice.map((e): Entry => ({ ...e, stem })))
  const above = voiceOf(true, "up"), below = voiceOf(false, "down")
  return bars.map((_, i) => {
    if (below[i][0].wholeBar) return [above[i]]
    if (above[i][0].wholeBar) return [below[i]]
    // Erst die obere gegen die Schläge der unteren, dann die untere gegen alles, was oben noch zu sehen ist: Wo beide schweigen, bleibt eine Pause.
    const top = hideRests(above[i], below[i].filter((e) => !isRest(e)))
    return [top, hideRests(below[i], top)]
  })
}
