// Schreibt Blöcke und Wiederholungen einer MIDI-Spur in Song-Ticks aus. Wiedergabe, Render und MIDI-Export benutzen
// denselben Code, auch für die Zusätze einer Note. Die gespeicherten Noten ändern sich dabei nie.
import { EngineError } from "../engine/errors"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Song } from "../types"
import { seededRandom } from "./random"

/** Noten und Regler-Ereignisse zusammen. Doppelt so viel, wie ein Song selbst höchstens enthält (Backend-Grenzen). */
export const MAX_FLAT_EVENTS = 600_000

export interface PlacedNote {
  start: number
  end: number
  /** Mit `transpose`. Nur bei Noten mit Sample kann sie außerhalb von 0 bis 127 liegen. */
  pitch: number
  velocity: number
  /** Tonhöhe, wie sie im Pattern steht. Danach richten sich Samples. */
  written: number
  /** Herkunft: die gespeicherte Note und der Block, aus dem sie kommt. Alle Schläge eines Wirbels zeigen auf dieselbe Note. */
  note: Note
  part: Part
}

export interface PlacedTrack {
  /** In der Reihenfolge der Blöcke, nicht nach Zeit. Gleiche Tonhöhen dürfen sich überlappen. */
  notes: PlacedNote[]
  /** Der Tick im Ereignis selbst zählt ab Pattern-Anfang, es gilt `tick`. */
  events: { tick: number; event: MidiEvent }[]
}

/** Zählt jedes ausgeschriebene Element, bevor es entsteht: So bricht ein riesiger Block sofort ab. */
export class Budget {
  private left: number
  constructor(limit = MAX_FLAT_EVENTS) {
    this.left = limit
  }
  take(n: number): void {
    this.left -= n
    if (this.left < 0) throw new EngineError("too_many_events")
  }
}

/**
 * Mit Transponieren und Anschlag-Versatz, ohne den Zeitversatz der Spur (`delay_ms`). Stumme Blöcke fehlen. `plain`: jede
 * Note so, wie sie geschrieben steht, ohne Zusätze und Raster. `firstRound`: Die Blöcke setzen erst bei diesem Durchlauf
 * ein, gewürfelt wird trotzdem wie im ganzen.
 */
export function placeTrack(patterns: Song["patterns"], track: MidiTrack, budget: Budget, plain = false, firstRound = 0): PlacedTrack {
  const out: PlacedTrack = { notes: [], events: [] }
  for (const part of track.parts) {
    const pattern = patterns[part.pattern_id]
    if (!pattern || part.mute || pattern.length < 1) continue
    const partEnd = part.tick_start + part.length
    const silent = plain ? NOBODY : silentRows(pattern)
    eachRepeat(part, pattern, budget, (base, from, to, round) => {
      for (const note of pattern.notes) {
        const [tick, duration, pitch, velocity] = note
        if (tick < from || tick >= to || silent(pitch) || !(plain || falls(part.id, firstRound + round, note))) continue
        const transposed = pitch + track.transpose
        if ((transposed < 0 || transposed > 127) && (plain || !track.pads?.[pitch])) continue
        // Swing und Verschiebung schieben eine Note höchstens bis an den Rand ihres Blocks.
        const wanted = base + (plain ? tick : swung(pattern, tick, pitch) + (note[4]?.s ?? 0))
        const start = Math.max(part.tick_start, Math.min(wanted, partEnd - 1))
        const loud = Math.min(127, Math.max(1, velocity + track.velocity_offset))
        const count = plain ? 1 : strokes(note)
        for (let k = 0; k < count; k++) {
          const at = start + Math.round((k * duration) / count)
          if (at >= partEnd) break
          out.notes.push({ start: at, end: Math.min(start + Math.round(((k + 1) * duration) / count), partEnd), pitch: transposed, velocity: loud, written: pitch, note, part })
        }
      }
      for (const event of pattern.events) {
        if (event[0] >= from && event[0] < to) out.events.push({ tick: base + event[0], event })
      }
    })
  }
  return out
}

/**
 * Würfelt, ob eine Note in diesem Durchlauf klingt. Der Startwert hängt nur an Block, Durchlauf, Stelle und Tonhöhe:
 * Andere Noten ändern nichts daran, und Wiedergabe, Render und Export würfeln dasselbe. Wird ein Block geteilt, bekommt
 * die rechte Hälfte eine neue ID und zählt ihre Durchläufe von vorn. Sie fällt danach anders, das ist so gewollt.
 */
function falls(partId: string, round: number, [tick, , pitch, , extra]: Note): boolean {
  const chance = extra?.p ?? 1
  return chance >= 1 || seededRandom(seedOf(`${partId}/${round}/${tick}/${pitch}`))() < chance
}

const NOBODY = () => false

/**
 * Stumme Zeilen, nach denselben Regeln wie bei Spuren: Hat eine Zeile Solo, klingen nur Zeilen mit Solo, und eine stumme
 * bleibt auch mit Solo stumm. Gilt nur in diesem Pattern. Zeilen zählen nach der geschriebenen Tonhöhe.
 */
export function silentRows({ grid: { rows } }: Pattern): (pitch: number) => boolean {
  if (!rows) return NOBODY
  const anySolo = Object.values(rows).some((row) => row.solo)
  return (pitch) => (rows[pitch]?.mute ?? false) || (anySolo && !rows[pitch]?.solo)
}

const EPS = 1e-6

/**
 * Stelle einer Note mit Swing: Jeder zweite Schritt kommt um `swing` halbe Schritte später, wie beim Quantisieren. Was
 * dazwischen liegt, wandert anteilig mit. So überholt keine Note eine andere, und es stört nicht, dass Schritte bei
 * krummen Teilungen auf gerundeten Ticks liegen. Bei ungerader Schrittzahl hat der letzte keinen Partner und bleibt gerade.
 */
export function swung({ length, grid }: Pattern, tick: number, pitch: number): number {
  const swing = grid.rows?.[pitch]?.swing ?? grid.swing
  if (!swing) return tick
  const step = length / grid.steps
  const at = tick / step
  const pair = 2 * Math.floor(at / 2 + EPS)
  if (pair + 1 > grid.steps - 1 + EPS) return tick
  const inside = at - pair
  const late = swing / 2
  return Math.round((pair + (inside < 1 ? inside * (1 + late) : 1 + late + (inside - 1) * (1 - late))) * step + EPS)
}

/** Umkehrung von `swung`: Wo muss eine Note stehen, damit sie bei `heard` klingt? */
export function unswung({ length, grid }: Pattern, heard: number, pitch: number): number {
  const late = (grid.rows?.[pitch]?.swing ?? grid.swing) / 2
  if (!late) return heard
  const step = length / grid.steps
  const at = heard / step
  const pair = 2 * Math.floor(at / 2 + EPS)
  if (pair + 1 > grid.steps - 1 + EPS) return heard
  const inside = at - pair
  return Math.round((pair + (inside < 1 + late ? inside / (1 + late) : 1 + (inside - 1 - late) / (1 - late))) * step + EPS)
}

/** Startwert aus einem Text (FNV-1a) */
function seedOf(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash
}

/** Schläge eines Wirbels: Sie teilen sich die Länge der Note, jeder dauert mindestens einen Tick. */
export const strokes = ([, duration, , , extra]: Note): number => Math.max(1, Math.min(extra?.r ?? 1, duration))
const strokesOf = (notes: readonly Note[]): number => notes.reduce((sum, note) => sum + strokes(note), 0)

/** Einmal je Notenliste gezählt, der Song ist unveränderlich. */
const counted = new WeakMap<readonly Note[], number>()
function allStrokes(notes: readonly Note[]): number {
  let count = counted.get(notes)
  if (count === undefined) counted.set(notes, count = strokesOf(notes))
  return count
}

/**
 * Ruft `visit` je Durchlauf (ab 0) mit dem Pattern-Anfang im Song und dem hörbaren Ausschnitt des Patterns auf. Vorher
 * zählt es alles, was klingen kann, im Budget: jeden Schlag eines Wirbels, auch von Noten, die dann nicht fallen oder in
 * stummen Zeilen stehen. So hängt es nicht am Würfeln, ob sich ein Song abspielen lässt.
 */
export function eachRepeat(
  part: Part, pattern: Pattern, budget: Budget, visit: (base: number, from: number, to: number, round: number) => void,
): void {
  const size = allStrokes(pattern.notes) + pattern.events.length
  if (size === 0) return
  const offset = part.offset % pattern.length
  const rounds = Math.ceil((part.length + offset) / pattern.length)
  // Ganze Durchläufe zählen sofort. Von angeschnittenen (höchstens der erste und der letzte) zählt, was klingt: Sonst
  // ließe sich ein langes Pattern nach vielen Schnitten nicht mehr abspielen.
  const whole = (round: number) => (round > 0 || offset === 0) && part.length + offset >= (round + 1) * pattern.length
  const cut = (whole(0) ? 0 : 1) + (rounds > 1 && !whole(rounds - 1) ? 1 : 0)
  budget.take((rounds - cut) * size)
  for (let round = 0; round < rounds; round++) {
    const skipped = round * pattern.length
    const from = round === 0 ? offset : 0
    const to = Math.min(pattern.length, part.length + offset - skipped)
    if (!whole(round)) {
      const sounds = ([tick]: Note | MidiEvent) => tick >= from && tick < to
      budget.take(strokesOf(pattern.notes.filter(sounds)) + pattern.events.filter(sounds).length)
    }
    visit(part.tick_start - offset + skipped, from, to, round)
  }
}
