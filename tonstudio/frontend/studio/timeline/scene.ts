// Was die Zeitachse vom Song braucht, ohne Regler, Titel und Klänge. Reine Funktionen.
import { lastCurveTick } from "../../edit/automationMove"
import { tempoClock, type TempoClock } from "../../core/time"
import { isStatePart } from "../../edit/seamState"
import { slotOf } from "../../edit/slots"
import { audibleIds } from "../../engine/strip"
import type { Clip, Part, Pattern, Section, Song, Track } from "../../types"
import { trackColor } from "../facts"
import { groupItem, rowsOf } from "../rows"
import type { StripPoints } from "../strips"
import { barEnd, barStretches, type BarStretch } from "./grid"
import { noteIndex } from "./notes"

export interface Block {
  id: string
  start: number
  end: number
  name: string
  mute: boolean
  /** Teilt sich sein Pattern mit anderen Blöcken (Geister-Kopie) */
  shared: boolean
  /** Fehlt bei Audio-Clips */
  notes?: { part: Part; pattern: Pattern }
  /** Nur bei Audio-Clips, mit den inneren Enden der Blenden in Ticks */
  clip?: { clip: Clip; fadeIn: number; fadeOut: number }
}

export interface Lane {
  id: string
  color: string
  midi: boolean
  audio?: boolean
  /** Platz unter den MIDI-Spuren des Songs, bei Audiospuren unter diesen. Auch eingeklappte zählen. Sonst -1 */
  nr: number
  /** Nur in der Kopfzeile einer Gruppe: ihre Spuren für die Übersicht. Eigene Blöcke hat sie nicht. */
  members?: Lane[]
  /** Stumm oder still, weil eine andere Spur auf Solo steht */
  quiet: boolean
  transpose: number
  /** Tiefster und höchster Ton aller Blöcke der Spur, ohne Transponieren */
  low: number
  high: number
  blocks: Block[]
}

export interface Scene {
  /** Eine je Zeile der Spurliste */
  lanes: Lane[]
  sections: Section[]
  bars: BarStretch[]
  /** Für die Leisten, jeweils aufsteigend */
  points: StripPoints
  /** Ende der Zeitachse, immer ein Taktstrich */
  end: number
  /** Clips stehen in Sekunden. */
  clock: TempoClock
}

/** Kürzer wird die Zeitachse nie */
const MIN_BARS = 4

const content = (t: Track) => (t.kind === "midi" ? t.parts : t.clips)
const transposeOf = (t: Track) => (t.kind === "midi" ? t.transpose : 0)
const slotsOf = (t: Track) => (t.kind === "midi" ? t.slots : undefined)
/** Liegt das Pattern auf einem Platz, steht dessen Buchstabe vorn: In einer Folge heißen sonst alle Blöcke gleich. */
const blockName = (track: Track, patternId: string, name: string) => [slotOf(track, patternId), name].filter(Boolean).join(" · ")

/** Gleiches Bild? Lautstärke, Panorama, Klang und Titel zählen nicht. */
export function sameScene(a: Song, b: Song): boolean {
  if (a === b) return true
  return a.patterns === b.patterns && a.sections === b.sections && a.signature_map === b.signature_map
    && a.tempo_map === b.tempo_map && a.chords === b.chords && a.groups === b.groups && a.tracks.length === b.tracks.length
    && lastCurveTick(a) === lastCurveTick(b)
    && a.tracks.every((x, i) => {
      const y = b.tracks[i]
      return x === y || (x.id === y.id && x.color === y.color && x.mute === y.mute && x.solo === y.solo && x.group === y.group
        && content(x) === content(y) && transposeOf(x) === transposeOf(y) && slotsOf(x) === slotsOf(y)
        && (x.kind === "midi" || x.name === y.name))
    })
}

const OPEN: ReadonlySet<string> = new Set()

/** `folded`: eingeklappte Gruppen */
export function buildScene(song: Song, folded: ReadonlySet<string> = OPEN): Scene {
  const clock = tempoClock(song.tempo_map)
  const audible = audibleIds(song.tracks, song.groups)
  const bars = barStretches(song.signature_map)
  const users = new Map<string, number>()
  for (const t of song.tracks) if (t.kind === "midi") for (const p of t.parts) users.set(p.pattern_id, (users.get(p.pattern_id) ?? 0) + 1)
  let midi = 0
  let audio = 0
  const all = song.tracks.map((track, i): Lane => {
    const lane: Lane = {
      id: track.id, color: trackColor(track, i), midi: track.kind === "midi", audio: track.kind === "audio", nr: track.kind === "midi" ? midi++ : audio++, quiet: !audible.has(track.id), transpose: transposeOf(track), low: 127, high: 0, blocks: [],
    }
    if (track.kind === "audio") {
      lane.blocks = track.clips.map((c) => ({
        id: c.id, start: clock.toTicks(c.t_start), end: clock.toTicks(c.t_start + c.src_end - c.src_start),
        name: track.name || (c.source_rel.split("/").pop() ?? ""), mute: false, shared: false,
        clip: { clip: c, fadeIn: clock.toTicks(c.t_start + c.fade_in), fadeOut: clock.toTicks(c.t_start + c.src_end - c.src_start - c.fade_out) },
      }))
      return lane
    }
    for (const part of track.parts) {
      const pattern = song.patterns[part.pattern_id]
      if (!pattern || isStatePart(song.patterns, part)) continue
      const { low, high } = noteIndex(pattern)
      lane.low = Math.min(lane.low, low)
      lane.high = Math.max(lane.high, high)
      lane.blocks.push({
        id: part.id, start: part.tick_start, end: part.tick_start + part.length, name: blockName(track, part.pattern_id, pattern.name), mute: part.mute,
        shared: users.get(part.pattern_id)! > 1, notes: { part, pattern },
      })
    }
    return lane
  })
  const lanes = rowsOf(song, folded).map((row): Lane => {
    if (row.kind === "track") return all[row.index]
    const members = all.slice(row.index, row.index + row.tracks.length)
    return {
      id: groupItem(row.group.id), color: row.group.color ?? members[0].color, midi: false, nr: -1, members, quiet: members.every((m) => m.quiet),
      transpose: 0, low: 127, high: 0, blocks: [],
    }
  })
  const last = [...all.flatMap((l) => l.blocks.map((b) => b.end)), ...song.sections.map((s) => s.tick_end), lastCurveTick(song)]
    .reduce((m, n) => Math.max(m, n), 0)
  const { tempo_map, signature_map } = song
  const points = { chords: [...song.chords].sort((a, b) => a.tick - b.tick), tempo_map, signature_map }
  return { lanes, sections: song.sections, bars, points, end: Math.max(barEnd(bars, last), bars[0].length * MIN_BARS), clock }
}

/** Blöcke, die zwischen `from` und `to` zu sehen sind */
export const visibleBlocks = (lane: Lane, from: number, to: number): Block[] => lane.blocks.filter((b) => b.start < to && b.end > from)
