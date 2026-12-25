// Verteilt die Noten eines Systems auf höchstens zwei Stimmen je Takt, bündelt Akkorde, füllt Pausen und teilt an Taktstrichen mit
// Bindebogen. Eingabe ist, was fit.ts liefert. Reine Funktionen.
import type { ScoreBar } from "./bars"
import type { ScoreNote, Source } from "./smooth"
import { writeSpan, type TripletRange, type Value } from "./values"

export interface Head {
  pitch: number
  /** Bindebogen vom vorigen und zum nächsten Kopf derselben Tonhöhe */
  tieIn: boolean
  tieOut: boolean
  sources?: readonly Source[]
}
export interface Entry extends Value {
  /** Leer: Pause. Sonst nach Tonhöhe, von unten */
  heads: Head[]
  /** Pause über den ganzen Takt */
  wholeBar: boolean
  /** Feste Halsrichtung, sonst entscheidet die Stimme */
  stem?: "up" | "down"
  /** Pause, die nur den Takt füllt und nicht zu sehen ist */
  hidden?: boolean
}
/** Eine oder zwei Stimmen, die erste ist die obere. Jede füllt den Takt genau aus. */
export type BarVoices = Entry[][]

interface Piece {
  note: ScoreNote
  from: number
  to: number
}
interface Chord {
  from: number
  to: number
  pieces: Piece[]
}

const highest = ({ pieces }: Chord) => Math.max(...pieces.map((p) => p.note.pitch))
const merged = (chords: readonly Chord[]): Chord => ({ from: chords[0].from, to: Math.max(...chords.map((c) => c.to)), pieces: chords.flatMap((c) => c.pieces) })

/** Noten mit gleichem Anfang, gleich lange als ein Akkord, der längste zuerst */
function chordsAt(pieces: readonly Piece[]): Chord[] {
  const byEnd = new Map<number, Chord>()
  for (const p of pieces) {
    const chord = byEnd.get(p.to)
    if (chord) chord.pieces.push(p)
    else byEnd.set(p.to, { from: p.from, to: p.to, pieces: [p] })
  }
  return [...byEnd.values()].sort((a, b) => b.to - a.to)
}

/** `pieces` ist nach Anfang geordnet. Was in zwei Stimmen nicht passt, endet früher oder teilt sich einen Akkord. */
function assign(pieces: readonly Piece[]): Chord[][] {
  const voices: [Chord[], Chord[]] = [[], []]
  const busy = (v: number, at: number) => (voices[v].at(-1)?.to ?? 0) > at
  for (let i = 0; i < pieces.length;) {
    const { from } = pieces[i]
    let end = i
    while (end < pieces.length && pieces[end].from === from) end++
    const [first, ...others] = chordsAt(pieces.slice(i, end))
    i = end
    let free = [0, 1].filter((v) => !busy(v, from))
    if (free.length === 0) {
      // Beide klingen noch: Die Stimme, die ohnehin früher fertig wäre, macht Platz.
      const v = voices[0].at(-1)!.to <= voices[1].at(-1)!.to ? 0 : 1
      voices[v].at(-1)!.to = from
      free = [v]
    }
    if (free.length === 1 || others.length === 0) voices[free[0]].push(merged([first, ...others]))
    else {
      const rest = merged(others), up = highest(first) >= highest(rest)
      voices[0].push(up ? first : rest)
      voices[1].push(up ? rest : first)
    }
  }
  if (voices[1].length === 0) return [voices[0]]
  const mean = (chords: Chord[]) => chords.reduce((sum, c) => sum + highest(c), 0) / chords.length
  return mean(voices[1]) > mean(voices[0]) ? [voices[1], voices[0]] : voices
}

function writeVoice(bar: ScoreBar, triplets: readonly TripletRange[], chords: readonly Chord[], cut: Set<ScoreNote>): Entry[] {
  const out: Entry[] = []
  const rest = (from: number, to: number) => { for (const v of writeSpan(bar, triplets, from, to, true)) out.push({ ...v, heads: [], wholeBar: false }) }
  let at = 0
  for (const { from, to, pieces } of chords) {
    if (from > at) rest(at, from)
    const sorted = [...pieces].sort((a, b) => a.note.pitch - b.note.pitch), values = writeSpan(bar, triplets, from, to, false)
    values.forEach((v, i) => out.push({
      ...v, wholeBar: false,
      heads: sorted.map(({ note }) => ({ pitch: note.pitch, sources: note.sources, tieIn: i > 0 || note.start < bar.at + from, tieOut: i < values.length - 1 || (to === bar.length && note.end > bar.at + to) })),
    }))
    for (const { note } of pieces) if (to < bar.length) cut.add(note)
    at = to
  }
  if (at < bar.length) rest(at, bar.length)
  return out
}

/** Ein System über alle Takte. `notes` ist nach Anfang geordnet. */
export function writeStaff(notes: readonly ScoreNote[], bars: readonly ScoreBar[], triplets: readonly TripletRange[][]): BarVoices[] {
  /** Diese Noten sind zu Ende geschrieben, auch wenn sie im Song noch weiterklingen. */
  const cut = new Set<ScoreNote>()
  let next = 0, held: ScoreNote[] = []
  return bars.map((bar, i) => {
    const barEnd = bar.at + bar.length
    held = held.filter((n) => n.end > bar.at && !cut.has(n))
    while (next < notes.length && notes[next].start < barEnd) held.push(notes[next++])
    if (held.length === 0) return [[{ at: 0, length: bar.length, name: "whole", dot: false, triplet: false, heads: [], wholeBar: true }]]
    const pieces = held.map((note): Piece => ({ note, from: Math.max(0, note.start - bar.at), to: Math.min(bar.length, note.end - bar.at) }))
    return assign(pieces).map((chords) => writeVoice(bar, triplets[i], chords, cut))
  })
}
