// Der Stift: Wo entstünde eine Note, und wie kommt sie in den Song. Für Maus und Tastatur. Ohne React.
import type { SongScore } from "../../score/songScore"
import { pitchAtStage, type StaffInfo } from "../../score/staves"
import { VELOCITY } from "../piano/roll"
import { audition, position, usePlayer } from "../player"
import { useStudio } from "../store"
import { chosenTrack, useTrackChoice } from "../trackChoice"
import { pointAt, rowOf, snapTick } from "./sheetPoints"
import { penStep, usedPitch, useSheetTool, valueTicks } from "./sheetTool"
import type { SheetView } from "./sheetView"
import { placeNote, type Written } from "./sheetWrite"

/** So weit neben den Linien schreibt der Stift noch, in Stufen: fünf Hilfslinien. Weiter weg ist leeres Papier. */
const REACH = 11

export interface PenTarget extends StaffInfo {
  score: SongScore
  tick: number
  row: number
  /** Klingend, mit dem Transponieren der Spur */
  pitch: number
}

/** Was der Stift an diesem Punkt setzt, `null`: nichts, dort ist ein Kopf oder kein Papier. `raised`: einen Halbton höher */
export function penTarget(view: SheetView, x: number, y: number, raised: boolean): PenTarget | null {
  const { paper } = view, { score } = paper, point = view.headAt(x, y) ? null : pointAt(paper, x, y)
  if (!point || !score || point.off > REACH) return null
  const { staff } = point
  const tick = snapTick(score.bars, point.tick, penStep(score.grid, useSheetTool.getState().value))
  return { ...staff, score, tick, row: point.row, pitch: pitchAtStage(point.stage, score.tonality, staff.drums) + (raised && !staff.drums ? 1 : 0) }
}

/** Setzt die Note im gewählten Wert und lässt sie kurz hören. */
export function writeNote({ bars }: SongScore, trackId: string, tick: number, pitch: number): Written {
  const track = useStudio.getState().song?.tracks.find((t) => t.id === trackId)
  if (track?.kind !== "midi") return "none"
  const result = placeNote(bars, trackId, tick, pitch, valueTicks(useSheetTool.getState().value))
  if (result === "done") {
    usedPitch(trackId, pitch)
    if (usePlayer.getState().state !== "playing") void audition(trackId, pitch - track.transpose, VELOCITY)
  }
  return result
}

/** Stelle am Abspielstrich auf der gewählten Spur, so hoch wie dort die letzte Note. Beim ersten Mal in der Mitte der Linien. */
export function targetAtCursor(score: SongScore): { trackId: string; tick: number; pitch: number } | null {
  const { song } = useStudio.getState()
  if (!song) return null
  const chosen = chosenTrack(song, useTrackChoice.getState().id)?.id ?? "", trackId = score.trackIds.includes(chosen) ? chosen : score.trackIds[0]
  const { drums, clef } = score.staves[rowOf(score, trackId, 127)], { pitches, value } = useSheetTool.getState()
  const middle = pitchAtStage(drums ? 31 : (clef.sign === "F" ? 22 : 34) + 7 * clef.octave, score.tonality, drums)
  return { trackId, tick: snapTick(score.bars, position(), penStep(score.grid, value)), pitch: pitches[trackId] ?? middle }
}
