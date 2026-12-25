// Offene Vorschläge blass auf der Zeitachse. Sie liegen über der Szene und gehören nicht dazu: Auswahl, Ziehen und Kopieren
// kennen sie nicht, der Song ändert sich nie. Titel sind Fremdtext, auf dem Canvas bleiben sie reiner Text.
import { fittedPattern, type Proposal, type ProposalSummary } from "../../edit/proposals"
import type { Pattern, Song } from "../../types"
import { TRACK_COLORS } from "../facts"
import { drawNotes, FONT, label, TEXT } from "./draw"
import { ROW_HEIGHT, ROW_PITCH } from "./layout"
import { noteIndex } from "./notes"
import type { Palette } from "./palette"
import type { Block, Lane, Scene } from "./scene"
import { tickToX, xToTick, type View } from "./view"

export interface Ghost {
  id: string
  /** Zeile auf der Zeitachse. Neue Spuren stehen unter allen vorhandenen. */
  row: number
  /** Wie die Spur, aber mit Platz für die Töne des Vorschlags */
  lane: Lane
  /** `notes` fehlt, solange sie laden. */
  block: Block
  fresh: boolean
  /** Eingeklappte Gruppe: nur ein Streifen */
  slim: boolean
  /** So viele Namen stehen an dieser Stelle schon darüber. */
  rank: number
  heard: boolean
}
export interface Ghosts {
  list: readonly Ghost[]
  /** Zusätzliche Zeilen für neue Spuren */
  rows: number
  /** Ende des letzten Vorschlags in Ticks */
  end: number
}
export const NO_GHOSTS: Ghosts = { list: [], rows: 0, end: 0 }

const NAME_PITCH = 13
const MAX_RANK = 3
const MIN_PX = 4
const SLIM_HEIGHT = 8

const overlap = (a: Block, b: Block) => a.start < b.end && b.start < a.end

/** Zuletzt gerechnet, je Pattern: Sonst gingen bei jeder Änderung am Song alle Noten aller Vorschläge noch einmal durch. */
const fitted = new WeakMap<Pattern, { transpose: number; velocity: number; pads: unknown; pattern: Pattern | null }>()

/** Die Noten, wie sie auf der Spur stünden. `null`: noch nicht geladen, oder sie passen dort nicht mehr. */
function patternOn(song: Song, proposal: Proposal | undefined): Pattern | null {
  if (!proposal) return null
  const { target, pattern } = proposal
  const track = song.tracks.find((t) => t.id === target.track_id)
  if (track?.kind !== "midi") return pattern
  const { transpose, velocity_offset: velocity, pads } = track
  const last = fitted.get(pattern)
  if (last && last.transpose === transpose && last.velocity === velocity && last.pads === pads) return last.pattern
  let found: Pattern | null = null
  try {
    found = fittedPattern(pattern, target, track)
  } catch {
    // Den Grund nennt das Übernehmen.
  }
  fitted.set(pattern, { transpose, velocity, pads, pattern: found })
  return found
}

export function buildGhosts(
  song: Song, scene: Scene, open: readonly ProposalSummary[], full: Readonly<Record<string, Proposal>>, heard: string | null, name: (title: string) => string,
): Ghosts {
  const list: Ghost[] = []
  let rows = 0
  for (const { id, title, target, tick_start, length } of open) {
    const fresh = target.track_id === null
    // Die Kopfzeile kennt ihre Spuren auch, wenn die Gruppe offen ist: Sie gilt nur, wenn die Spur keine eigene Zeile hat.
    const shown = fresh ? -1 : scene.lanes.findIndex((l) => l.id === target.track_id)
    const at = fresh || shown >= 0 ? shown : scene.lanes.findIndex((l) => l.members?.some((m) => m.id === target.track_id))
    if (!fresh && at < 0) continue          // Die Spur gibt es nicht mehr, das steht im Fenster.
    const row = fresh ? scene.lanes.length + rows : at
    const home = scene.lanes[at] as Lane | undefined
    const lane: Lane = home?.members?.find((m) => m.id === target.track_id) ?? home ?? {
      id, color: TRACK_COLORS[(song.tracks.length + rows) % TRACK_COLORS.length], midi: true, nr: -1, quiet: false, transpose: 0, low: 127, high: 0, blocks: [],
    }
    if (!lane.midi) continue
    if (fresh) rows++
    const pattern = patternOn(song, full[id])
    const { low, high } = pattern ? noteIndex(pattern) : { low: 127, high: 0 }
    const block: Block = {
      id, start: tick_start, end: tick_start + length, name: name(title), mute: false, shared: false,
      ...(pattern && { notes: { part: { id, pattern_id: id, tick_start, length, offset: 0, mute: false }, pattern } }),
    }
    const above = list.filter((g) => g.row === row && overlap(g.block, block)).map((g) => g.rank + 1)
    list.push({
      id, row, fresh, block, slim: home?.members !== undefined, heard: heard === id, lane: { ...lane, low: Math.min(lane.low, low), high: Math.max(lane.high, high) },
      rank: Math.min(MAX_RANK, Math.max(lane.blocks.some((b) => overlap(b, block)) ? 1 : 0, ...above)),
    })
  }
  return list.length === 0 ? NO_GHOSTS : { list, rows, end: Math.max(...list.map((g) => g.block.end)) }
}

/** Vorschlag unter dem Zeiger, bei mehreren der oberste. `y` zählt ab der ersten Zeile. */
export function ghostAt({ list }: Ghosts, view: View, x: number, y: number): string | null {
  const row = Math.floor(y / ROW_PITCH)
  if (y < 0 || y - row * ROW_PITCH >= ROW_HEIGHT) return null
  return list.findLast((g) => {
    const left = tickToX(view, g.block.start)
    return g.row === row && x >= left && x < Math.max(left + MIN_PX, tickToX(view, g.block.end))
  })?.id ?? null
}

/** Zeichnet die Vorschläge auf die fertigen Zeilen. Das Canvas liegt an der Stelle `top`. */
export function drawGhosts(ctx: CanvasRenderingContext2D, { list }: Ghosts, view: View, colors: Palette, top: number, height: number): void {
  const [from, to] = [xToTick(view, 0), xToTick(view, view.width)]
  ctx.save()
  ctx.font = FONT
  ctx.textBaseline = "middle"
  for (const { row, lane, block, fresh, slim, rank, heard } of list) {
    const y = row * ROW_PITCH - top
    if (y >= height || y + ROW_HEIGHT <= 0) continue
    if (fresh) {
      // Unter der neuen Spur bleibt das Raster zu sehen.
      ctx.globalAlpha = 0.5
      ctx.fillStyle = colors.deep
      ctx.fillRect(0, y, view.width, ROW_HEIGHT)
    }
    if (block.start >= to || block.end <= from) continue
    const left = Math.max(-4, tickToX(view, block.start))
    const right = Math.min(view.width + 4, tickToX(view, block.end))
    const wide = Math.max(MIN_PX, right - left - 1)
    const [t, tall] = slim ? [y + ROW_HEIGHT - SLIM_HEIGHT - 2, SLIM_HEIGHT] : [y, ROW_HEIGHT]
    ctx.fillStyle = lane.color
    ctx.globalAlpha = heard ? 0.22 : 0.08
    ctx.fillRect(left, t, wide, tall)
    ctx.globalAlpha = heard ? 1 : 0.45
    if (!slim) drawNotes(ctx, view, lane, block, y, from, to)
    ctx.globalAlpha = heard ? 1 : 0.8
    ctx.strokeStyle = heard ? TEXT : lane.color
    ctx.lineWidth = 1
    ctx.setLineDash([5, 4])
    ctx.strokeRect(left + 0.5, t + 0.5, Math.max(1, wide - 1), tall - 1)
    if (slim) continue
    ctx.fillStyle = TEXT
    label(ctx, block.name, left, right, y + 8 + rank * NAME_PITCH)
  }
  ctx.restore()
}
