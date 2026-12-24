// Befehle für ausgewählte Audio-Clips, gleich für Menü und Tasten. Gerechnet wird in edit/clips.ts.
import { tempoClock } from "../core/time"
import { chosenClips, clipEnd, crossfadeClips, deleteClips, doubleClips, fitClipsToBars, glueClips, isAudio, missesBars, pasteClips, setClipTempo, setFade, splitClips, stepClipGain, trimEnd, trimStart, type PastedClip } from "../edit/clips"
import { EditError } from "../edit/errors"
import type { Song } from "../types"
import { editParts, editSong, useEditNotice } from "./blockActions"
import { getAudio, putClip } from "./clipboard"
import { seek, usePlayer } from "./player"
import { selected } from "./selection"
import { useStudio } from "./store"

export const CLIP_ACTIONS = ["cut", "copy", "paste", "split", "glue", "double", "crossfade", "trim_start", "trim_end", "fade_in", "fade_out", "fade_none", "fit_bars", "tempo_reset", "louder", "quieter", "delete"] as const
export type ClipAction = (typeof CLIP_ACTIONS)[number]
const STEP_DB = 1

export const selectedClips = (song: Song): string[] => chosenClips(song, selected()).map((c) => c.id)

/** Was der Befehl an der Songstelle `second` aus dem Song macht */
function changed(song: Song, ids: string[], action: ClipAction, second: number): Song {
  const each = (edit: (song: Song, id: string, start: number, end: number) => Song) => chosenClips(song, ids)
    .filter((c) => second > c.t_start && second < clipEnd(c)).reduce((s, c) => edit(s, c.id, c.t_start, clipEnd(c)), song)
  switch (action) {
    case "cut": case "delete": return deleteClips(song, ids)
    case "copy": return song
    case "paste": return pasteClips(song, getAudio(), second)
    case "split": return splitClips(song, ids, second)
    case "glue": return glueClips(song, ids)
    case "double": return doubleClips(song, ids)
    case "crossfade": return crossfadeClips(song, ids)
    case "trim_start": return each((s, id, start) => trimStart(s, [id], second - start))
    case "trim_end": return each((s, id, _, end) => trimEnd(s, [id], second - end, () => undefined))
    case "fade_in": return each((s, id, start) => setFade(s, [id], "fade_in", second - start))
    case "fade_out": return each((s, id, _, end) => setFade(s, [id], "fade_out", end - second))
    case "fade_none": return setFade(setFade(song, ids, "fade_in", 0), ids, "fade_out", 0)
    case "fit_bars": return fitClipsToBars(song, ids)
    case "tempo_reset": return setClipTempo(song, ids, 1)
    case "louder": return stepClipGain(song, ids, STEP_DB)
    case "quieter": return stepClipGain(song, ids, -STEP_DB)
  }
}
const secondAt = (song: Song, tick: number) => tempoClock(song.tempo_map).toSeconds(tick)

/** Bewirkt der Befehl gerade etwas? */
export function canClip(song: Song, action: ClipAction, tick: number): boolean {
  const ids = selectedClips(song)
  if (action === "copy") return ids.length > 0
  if (action === "fit_bars" && missesBars(song, ids)) return true          // die Meldung kommt beim Ausführen
  try { return changed(song, ids, action, secondAt(song, tick)) !== song } catch (e) {
    if (e instanceof EditError) return true          // die Meldung kommt beim Ausführen
    throw e
  }
}

/** Clips für die Zwischenablage */
export function heldClips(song: Song, ids: readonly string[]): PastedClip[] {
  const chosen = new Set(ids)
  return song.tracks.filter(isAudio).flatMap((t) => t.clips.filter((c) => chosen.has(c.id)).map((clip) => ({ clip, trackId: t.id })))
}

/** Passt Clips an ganze Takte an, ohne `bars` jeden an seinen Vorschlag. Was sich nicht so weit dehnen lässt, bleibt, und das steht dann da. */
export function fitBars(ids: readonly string[], bars?: number): void {
  const { song } = useStudio.getState()
  if (!song) return
  const misses = missesBars(song, ids, bars)
  editSong("clip_tempo", (s) => fitClipsToBars(s, ids, bars))
  if (misses) useEditNotice.setState({ error: null, hint: "clip_bars", trackId: undefined })
}

/** Danach steht der Abspielstrich hinter dem Eingefügten, wie bei Blöcken. */
function paste(edit: (song: Song) => Song): void {
  const before = useStudio.getState().song
  editParts("clip_paste", edit, true)
  const { song } = useStudio.getState()
  if (!song || song === before || usePlayer.getState().state !== "stopped") return
  seek(Math.round(tempoClock(song.tempo_map).toTicks(Math.max(...chosenClips(song, selected()).map(clipEnd)))))
}

/** `tick`: Stelle zum Teilen, Einfügen, Kürzen und Blenden. Wirkt nur auf Clips, Blöcke in der Auswahl bleiben, wie sie sind. */
export function runClipAction(action: ClipAction, tick: number): void {
  const { song } = useStudio.getState()
  if (!song) return
  const ids = selectedClips(song), second = secondAt(song, tick)
  if (ids.length === 0 && action !== "paste") return
  if (action === "copy" || action === "cut") putClip(null, heldClips(song, ids))
  const edit = (s: Song) => changed(s, ids, action, second)
  if (action === "cut") editParts("clip_cut", edit)
  else if (action === "paste") paste(edit)
  else if (action === "split") editParts("clip_split", edit)
  else if (action === "glue") editParts("clip_glue", edit)
  else if (action === "double") editParts("clip_double", edit, true)
  else if (action === "crossfade") editParts("clip_crossfade", edit)
  else if (action === "trim_start" || action === "trim_end") editParts("clip_trim", edit)
  else if (action === "fade_in" || action === "fade_out" || action === "fade_none") editParts("clip_fade", edit)
  else if (action === "fit_bars") fitBars(ids)
  else if (action === "tempo_reset") editParts("clip_tempo", edit)
  else if (action === "louder" || action === "quieter") editParts("clip_gain", edit)
  else if (action === "delete") editParts("clip_delete", edit)
}
