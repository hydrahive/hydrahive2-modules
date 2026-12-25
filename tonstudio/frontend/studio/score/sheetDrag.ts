// Ein Zug an einem Notenkopf: von der Maus zum Weg der Noten, zur Vorschau und zur Änderung. Ohne React.
import { silentRows } from "../../core/place"
import type { NoteSet } from "../../edit/noteList"
import type { SongScore } from "../../score/songScore"
import { drumSteps, stageOfPitch } from "../../score/staves"
import type { MidiTrack, Note, Pattern } from "../../types"
import { useEditNotice } from "../blockActions"
import { change } from "../piano/noteActions"
import { useNoteSelection } from "../piano/noteSelection"
import { useStudio } from "../store"
import { chosenOn, pickHead } from "./sheetEdits"
import { moveOnSheet, type Move } from "./sheetMoves"
import type { HeadHit } from "./sheetPage"
import { placeOf, pointAt, rowOf, type GhostHead } from "./sheetPoints"
import { collides, fitTicks, roomFor } from "./sheetRange"
import { gridStep, usedPitch } from "./sheetTool"
import type { SheetView } from "./sheetView"

/** So weit darf die Hand zur Seite rutschen, ohne dass sich die Zeit ändert (Pixel). */
const SLIP = 7
/** Mehr Köpfe zeigt die Vorschau nicht, sonst stockt sie. */
const MOST = 300

export interface DragPreview {
  heads: GhostHead[]
  /** Klingende Tonhöhe der gegriffenen Note */
  pitch: number
}

export class SheetDrag {
  readonly track: MidiTrack
  private readonly view: SheetView
  private readonly score: SongScore
  private readonly pattern: Pattern
  private readonly patternId: string
  private readonly notes: NoteSet
  private readonly note: Note
  /** Weg in der Zeit, der alle Noten auf dem Blatt lässt */
  private readonly room: readonly [number, number]
  private readonly from: { x: number; y: number; tick: number; stage: number; line: string; pitch: number }
  /** Wohin es zuerst ging, gilt mit Umschalt */
  private readonly axis: "time" | "pitch"
  private readonly ghosts: { note: Note; tick: number }[]
  /** Warum der Zug nichts geändert hat */
  refused: "score_muted" | "score_taken" | null = null
  private move: Move = { ticks: 0, steps: 0, chromatic: false }

  /** Wählt den gegriffenen Kopf, wenn er es noch nicht ist. `null`: Daran lässt sich nicht ziehen. */
  static begin(view: SheetView, { head, tick }: HeadHit, dx: number, dy: number): SheetDrag | null {
    const { score } = view.paper, [source] = head.sources, line = pointAt(view.paper, head.x, head.y)
    if (!score || !source || !line) return null
    if (!head.sources.some(({ note }) => useNoteSelection.getState().chosen.has(note))) pickHead(head, false)
    const now = chosenOn(score), own = head.sources.find(({ note }) => now?.notes.has(note))
    const track = now?.song.tracks.find((t) => t.id === head.trackId)
    if (!now || !own || track?.kind !== "midi") return null
    return new SheetDrag(view, score, track, { ...now, note: own.note, room: roomFor([own.part, ...now.parts], now.pattern, now.notes) }, { x: head.x, y: head.y, tick, stage: line.stage, line: line.line, pitch: head.pitch }, dx, dy)
  }

  private constructor(view: SheetView, score: SongScore, track: MidiTrack, now: { pattern: Pattern; part: { pattern_id: string }; notes: NoteSet; note: Note; room: readonly [number, number] }, from: SheetDrag["from"], dx: number, dy: number) {
    this.view = view
    this.score = score
    this.track = track
    this.pattern = now.pattern
    this.patternId = now.part.pattern_id
    this.notes = now.notes
    this.note = now.note
    this.room = now.room
    this.from = from
    this.axis = Math.abs(dx) > Math.abs(dy) ? "time" : "pitch"
    this.ghosts = view.paper.pages.flatMap((p) => p.heads?.behind(now.notes) ?? []).filter((h) => !h.tieIn && h.trackId === track.id).slice(0, MOST)
      .flatMap((h) => { const own = h.sources.find((s) => now.notes.has(s.note)); return own ? [{ note: own.note, tick: score.bars[h.bar].start + h.at }] : [] })
  }

  /** Songstelle, an der die gegriffene Note jetzt stünde */
  get tick(): number {
    return this.from.tick + this.move.ticks
  }

  /** Der Song hat sich seitdem geändert, etwa durch Rückgängig. */
  get stale(): boolean {
    return useStudio.getState().song?.patterns[this.patternId] !== this.pattern
  }

  /** `dx`, `dy`: Weg der Maus seit dem Griff */
  update(dx: number, dy: number, chromatic: boolean, locked: boolean): DragPreview | null {
    const { from, score, track } = this, { drums } = track.instrument, step = gridStep(score.grid)
    const to = pointAt(this.view.paper, from.x + dx, from.y + dy, { trackId: track.id, line: from.line })
    if (!to) return null
    const still = (locked && this.axis === "pitch") || (Math.abs(dx) < SLIP && to.line === from.line)
    const stages = locked && this.axis === "time" ? 0 : to.stage - from.stage
    this.move = {
      ticks: still ? 0 : fitTicks(Math.round((to.tick - from.tick) / step) * step, step, this.room), chromatic,
      steps: drums ? drumSteps(from.pitch, stages) : stages,
    }
    const moved = this.moved()
    const heads = this.ghosts.flatMap(({ note, tick }) => {
      const pitch = moved.get(note)![2] + track.transpose
      return placeOf(this.view.paper, tick + this.move.ticks, rowOf(score, track.id, pitch), stageOfPitch(pitch, score.tonality, drums)) ?? []
    })
    return { heads, pitch: moved.get(this.note)![2] + track.transpose }
  }

  private moved(): Map<Note, Note> {
    const { notes } = moveOnSheet(this.pattern, this.notes, this.move, this.track, this.score.tonality)
    return new Map(this.pattern.notes.flatMap((n, i): [Note, Note][] => (this.notes.has(n) ? [[n, notes[i]]] : [])))
  }

  /** Schreibt den Zug als einen Schritt in den Song. `false`: Es hat sich nichts geändert. */
  drop(): boolean {
    if (this.stale) return false
    const moved = this.moved(), silent = silentRows(this.pattern)
    const hint = [...moved.values()].some((n) => silent(n[2])) ? "score_muted" : collides(this.pattern, moved, gridStep(this.score.grid)) ? "score_taken" : null
    if (hint) {
      useEditNotice.setState({ error: null, hint })
      this.refused = hint
      return false
    }
    usedPitch(this.track.id, moved.get(this.note)![2] + this.track.transpose)
    return change("note_move", this.patternId, (p) => moveOnSheet(p, this.notes, this.move, this.track, this.score.tonality))
  }
}
