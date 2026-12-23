// Akkorde aus den Noten erkennen, je Takt oder halbem Takt. Gezählt wird, wie lange welcher Ton klingt. Der Akkord, der
// das am besten erklärt, gewinnt, der tiefste Ton am Anfang entscheidet mit. Reicht es nicht, steht dort „N.C.“.
// Nicht berücksichtigt: Haltepedal, Tonhöhenrad, der Zeitversatz der Spur und die Zusätze der Noten samt Swing. Ein Ton
// mit Wahrscheinlichkeit gehört zum Akkord, auch wenn er gerade nicht fällt.
import { barAt } from "../core/bars"
import { Budget, placeTrack, type PlacedNote } from "../core/place"
import { PPQ } from "../core/time"
import type { MidiTrack, Song } from "../types"
import { NO_CHORD } from "./arrange"
import { chordName, QUALITIES, spellChord, type Quality } from "./chordNames"
import { chordAt, type ChordPoint } from "./chords"
import { EditError } from "./errors"
import { LIMITS, withinLimits } from "./limits"
import { endOf, isMidi } from "./parts"

export interface DetectOptions {
  /** Ein Akkord je Takt oder je halbem Takt */
  per: "bar" | "half"
  /** Bereich in Ticks, `to` gehört nicht mehr dazu. Ohne Angabe der ganze Song. */
  from?: number
  to?: number
  /** Ersetzt vorhandene Akkorde im Bereich. Sonst bleiben alle stehen, und nur Lücken werden gefüllt. */
  overwrite?: boolean
}

interface Window {
  start: number
  end: number
  /** Ticks je Zählzeit */
  beat: number
}

/** So viele Zählungen „Note klingt in Takt“ höchstens: Lange Noten über sehr viele Takte halten sonst den Browser an. */
const MAX_VISITS = 5_000_000
/** Ab hier stehen in GM Trommeln und Geräusche auf normalen Kanälen (Holzblock, Taiko, Donner …). */
const FIRST_NOISE = 115

// Gewichte der Bewertung, Anteile an der ganzen klingenden Zeit. Abgestimmt an den erzeugten Begleitungen im Test.
const HEARD = 0.04
const EXTRA_TONE = 0.14
const LOW_NOTE = 0.25
/** Unterhalb davon (c, MIDI 48) spielt der Bass: Er bestimmt den Basston, seine Läufe sagen wenig über den Akkord. */
const BASS_BELOW = 48
const NO_FIFTH = 0.12
const ROOT_IN_BASS = 0.15
const RARE: Partial<Record<Quality, number>> = { dim: 0.05, aug: 0.08, sus2: 0.12, sus4: 0.1 }
const GOOD_ENOUGH = 0.5

/** Der Akkord eines Zeitfensters. `key` bestimmt nur die Schreibweise. */
export function guessChord(notes: readonly PlacedNote[], { start, end, beat }: Window, key: string | null): string {
  const weight = new Array<number>(12).fill(0)
  let low = Infinity
  let lowFirst = Infinity
  for (const n of notes) {
    const length = Math.min(n.end, end) - Math.max(n.start, start)
    // Der Ausklang des letzten Takts gehört nicht hierher.
    if (length <= 0 || (n.start < start && length < beat / 4)) continue
    weight[n.pitch % 12] += n.pitch < BASS_BELOW ? length * LOW_NOTE : length
    low = Math.min(low, n.pitch)
    if (n.start < start + beat / 2) lowFirst = Math.min(lowFirst, n.pitch)
  }
  const total = weight.reduce((a, b) => a + b, 0)
  const share = weight.map((w) => (total > 0 ? w / total : 0))
  if (share.filter((s) => s >= HEARD).length < 3) return NO_CHORD
  // Setzt der Bass erst später ein, liegt er weit unter dem ersten Ton.
  const bass = (lowFirst - low > 12 ? low : lowFirst) % 12

  let best: { root: number; quality: Quality; score: number } | undefined
  for (let root = 0; root < 12; root++) for (const quality of Object.keys(QUALITIES) as Quality[]) {
    const [, third, fifth, ...extra] = QUALITIES[quality].map((n) => share[(root + n) % 12])
    if (share[root] < HEARD || third < HEARD || extra.some((s) => s < HEARD)) continue
    // Ohne Quinte bleibt ein Dreiklang mehrdeutig, dim und aug leben von ihr.
    if (fifth < HEARD && extra.length === 0) continue
    const inside = (QUALITIES[quality] as readonly number[]).reduce((sum, n) => sum + share[(root + n) % 12], 0)
    const fit = 2 * inside - 1 - (fifth < HEARD ? NO_FIFTH : 0)
    if (fit < GOOD_ENOUGH) continue
    const score = fit - extra.length * EXTRA_TONE - (RARE[quality] ?? 0) + (root === bass ? ROOT_IN_BASS : 0)
    if (!best || score > best.score) best = { root, quality, score }
  }
  if (!best) return NO_CHORD
  return spellChord(best.root, best.quality, share[bass] >= HEARD ? bass : best.root, key)
}

const isDrums = ({ instrument: i, role }: MidiTrack) =>
  i.drums || role === "drums" || (i.soundfont === "builtin" && i.program >= FIRST_NOISE)

/** Alles, was im Bereich Töne spielt. Schlagzeug, stumme Blöcke und stumme Spuren fehlen, Solo zählt nicht. */
function harmony(song: Song, from: number, to: number): PlacedNote[] {
  const budget = new Budget()
  const muted = new Set(song.groups?.filter((g) => g.mute).map((g) => g.id))
  return song.tracks.filter(isMidi).filter((t) => !t.mute && !muted.has(t.group ?? "") && !isDrums(t)).flatMap((t) => {
    const parts = t.parts.filter((p) => p.tick_start < to && endOf(p) > from && song.patterns[p.pattern_id]?.kind !== "drums")
    return placeTrack(song.patterns, { ...t, parts }, budget, true).notes.filter((n) => n.start < to && n.end > from)
  })
}

/** Takte oder halbe Takte. Ungerade Takte teilen sich auf ganze Zählzeiten, die längere Hälfte zuerst (3/4: 2 + 1). */
function windowsOf(song: Song, per: DetectOptions["per"], from: number, to: number): Window[] {
  const out: Window[] = []
  for (let tick = from; tick < to;) {
    const bar = barAt(song.signature_map, tick)
    const beat = (PPQ * 4) / bar.signature.den
    const middle = bar.start + Math.ceil(bar.signature.num / 2) * beat
    const end = Math.min(per === "half" && tick < middle ? Math.min(middle, bar.next) : bar.next, to)
    out.push({ start: tick, end, beat })
    if (out.length > LIMITS.points) throw new EditError("points", LIMITS.points)
    tick = end
  }
  return out
}

/** Verteilt die Noten auf die Fenster, in denen sie klingen. */
function notesByWindow(notes: PlacedNote[], windows: Window[]): PlacedNote[][] {
  const out = windows.map((): PlacedNote[] => [])
  const visits = new Budget(MAX_VISITS)
  let first = 0
  for (const note of notes.sort((a, b) => a.start - b.start)) {
    while (first < windows.length && windows[first].end <= note.start) first++
    for (let i = first; i < windows.length && windows[i].start < note.end; i++) {
      visits.take(1)
      out[i].push(note)
    }
  }
  return out
}

/**
 * Trägt erkannte Akkorde ein. Ein vorhandener Akkord gilt bis zum Ende seines Takts (oder halben Takts), dahinter wird
 * wieder erkannt. Hinter dem Bereich gilt weiter, was dort vorher galt. Ohne Noten im Bereich ändert sich nichts.
 */
export function detectChords(song: Song, { per, from = 0, to = Infinity, overwrite = false }: DetectOptions): Song {
  const start = Math.max(0, Math.round(from))
  const stop = Math.round(to)
  if (!(stop > start)) return song
  const notes = harmony(song, start, stop)
  if (notes.length === 0) return song
  const last = notes.reduce((max, n) => Math.max(max, n.end), 0)
  const windows = windowsOf(song, per, start, Math.min(stop, last))
  const heard = notesByWindow(notes, windows)

  const sorted = [...song.chords].sort((a, b) => a.tick - b.tick)
  const inside = sorted.filter((c) => c.tick >= start && c.tick < stop)
  const kept = overwrite ? [] : inside
  const found: ChordPoint[] = []
  let k = 0
  windows.forEach((w, i) => {
    const own = kept[k]?.tick < w.end ? kept[k] : undefined
    while (k < kept.length && kept[k].tick < w.end) k++
    // Vor einem vorhandenen Akkord mitten im Takt zählt nur das Stück davor, wenn es mindestens eine Zählzeit lang ist.
    if (own && own.tick - w.start < w.beat) return
    found.push({ tick: w.start, name: guessChord(heard[i], own ? { ...w, end: own.tick } : w, song.key) })
  })
  const silence = windows[windows.length - 1].end
  if (silence < stop && stop < Infinity && !kept.some((c) => c.tick === silence)) found.push({ tick: silence, name: NO_CHORD })
  const after = chordAt(song, stop)?.name ?? NO_CHORD
  if (stop < Infinity && !sorted.some((c) => c.tick === stop)) found.push({ tick: stop, name: after })

  const before = sorted.filter((c) => c.tick < start)
  const fixed = new Set(kept)
  const chords = [...before]
  let running = before.at(-1)?.name ?? NO_CHORD
  for (const c of [...kept, ...found].sort((a, b) => a.tick - b.tick)) {
    if (fixed.has(c) || chordName(c.name) !== chordName(running)) {
      // Steht derselbe Akkord schon dort, bleibt sein Objekt.
      chords.push(inside.find((o) => o.tick === c.tick && o.name === c.name) ?? c)
      running = c.name
    }
  }
  chords.push(...sorted.filter((c) => c.tick >= stop))
  if (chords.length === song.chords.length && chords.every((c, i) => c === song.chords[i])) return song
  return withinLimits({ ...song, chords })
}
