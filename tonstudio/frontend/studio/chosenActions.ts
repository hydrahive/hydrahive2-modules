// Befehle der Tasten für alles, was ausgewählt ist: Blöcke, Audio-Clips oder beides zusammen. Beides zusammen ist ein Schritt im Verlauf.
import { tempoClock } from "../core/time"
import { clipParts } from "../edit/clipboard"
import { chosenClips, clipEnd, copyClips, deleteClips, glueClips, isAudio, pasteClips, splitClips } from "../edit/clips"
import { copyParts, deleteParts, glueParts, splitParts } from "../edit/parts"
import type { Song } from "../types"
import { editParts, oneStep, possible, runAction, useEditNotice, type BlockAction } from "./blockActions"
import { getAudio, getClip, getWait, putClip } from "./clipboard"
import { canClip, heldClips, runClipAction, selectedClips, type ClipAction } from "./clipActions"
import { position, seek, usePlayer } from "./player"
import { select, selected } from "./selection"
import { useStudio } from "./store"

/** Eine Geister-Kopie teilt sich ihre Noten. Clips teilen sich ihre Datei ohnehin, dort ist es eine Kopie. Stumm schalten und lösen gibt es für sie nicht. */
const FOR_CLIPS: Partial<Record<BlockAction, ClipAction>> = { cut: "delete", split: "split", glue: "glue", double: "double", ghost: "double", delete: "delete" }

const chosenParts = (song: Song) => { const chosen = selected(); return song.tracks.flatMap((t) => (t.kind === "midi" ? t.parts.filter((p) => chosen.has(p.id)) : [])) }

function copy(song: Song, clips: string[]): void {
  const parts = clipParts(song, [...selected()]), clock = tempoClock(song.tempo_map)
  const starts = chosenParts(song).map((p) => p.tick_start)
  if (!parts || clips.length === 0) return putClip(parts, heldClips(song, clips))
  const first = Math.min(...starts), firstClip = Math.min(...chosenClips(song, clips).map((c) => c.t_start))
  const start = Math.min(clock.toSeconds(first), firstClip)
  putClip(parts, heldClips(song, clips), { ticks: Math.max(0, first - Math.round(clock.toTicks(start))), seconds: firstClip - start })
}

/** Fügt Blöcke und Clips mit ihrem Abstand ein. Danach ist beides ausgewählt, der Abspielstrich steht hinter dem Letzten. */
function paste(song: Song, tick: number): void {
  const clock = tempoClock(song.tempo_map), wait = getWait(), ends: number[] = [], added: string[] = []
  // Passen die Clips nicht, kommt gar nichts, sonst stünden die Blöcke allein da.
  try { pasteClips(song, getAudio(), clock.toSeconds(tick) + wait.seconds) } catch (error) { return useEditNotice.setState({ error, hint: null }) }
  const run = (act: () => void) => { act(); ends.push(position()); added.push(...selected()) }
  oneStep(() => {
    run(() => runAction("paste", tick + wait.ticks))
    // Abgelehnt (eingefroren, zu viele): Dann kommen auch die Clips nicht, und die Meldung bleibt stehen.
    if (useStudio.getState().song !== song) run(() => runClipAction("paste", clock.toTicks(clock.toSeconds(tick) + wait.seconds)))
  })
  if (useStudio.getState().song === song) return
  select(added)
  if (usePlayer.getState().state === "stopped") seek(Math.max(...ends))
}

/** Was der Befehl aus Blöcken und Clips zusammen macht. Es ist eine einzige Änderung: Sperrt eine eingefrorene Spur sie, ändert sich nichts. */
function together(song: Song, action: BlockAction, clips: string[], tick: number, can: { split: boolean; glue: boolean }): Song {
  const parts = chosenParts(song).map((p) => p.id), clock = tempoClock(song.tempo_map)
  switch (action) {
    case "split": return splitClips(can.split ? splitParts(song, parts, tick) : song, clips, clock.toSeconds(tick))
    case "glue": return glueClips(can.glue ? glueParts(song, parts) : song, clips)
    case "double": case "ghost": {
      // Beides rückt um die ganze Auswahl nach hinten, so bleibt der Abstand zueinander.
      const all = chosenParts(song), sounds = chosenClips(song, clips), firstClip = Math.min(...sounds.map((c) => c.t_start))
      const from = Math.min(...all.map((p) => p.tick_start), clock.toTicks(firstClip))
      const ticks = Math.round(Math.max(...all.map((p) => p.tick_start + p.length), ...sounds.map((c) => clock.toTicks(clipEnd(c)))) - from)
      return copyClips(copyParts(song, parts, { ticks }, action === "ghost"), clips, { seconds: clock.toSeconds(clock.toTicks(firstClip) + ticks) - firstClip })
    }
    default: return deleteClips(deleteParts(song, parts), clips)
  }
}

/** `tick`: Stelle zum Teilen und Einfügen */
export function runChosen(action: BlockAction, tick: number): void {
  const { song } = useStudio.getState()
  if (!song) return
  if (action === "paste") {
    if (getAudio().length === 0) return runAction(action, tick)
    if (!song.tracks.some(isAudio)) return useEditNotice.setState({ error: null, hint: "paste_audio" })
    return getClip() ? paste(song, tick) : runClipAction(action, tick)
  }
  const clips = selectedClips(song), can = possible(song, selected(), tick)
  if (clips.length === 0) return runAction(action, tick)
  if (action === "copy" || action === "cut") copy(song, clips)
  if (action === "copy") return
  const own = FOR_CLIPS[action], audio = own !== undefined && canClip(song, own, tick)
  if (can.any && own) {
    if ((action === "split" || action === "glue") && !can[action] && !audio) return useEditNotice.setState({ error: null, hint: action })
    return editParts(action, (s) => together(s, action, clips, tick, can), own === "double")
  }
  if (can.any) return runAction(action, tick)          // stumm schalten und lösen
  if (audio) runClipAction(own, tick)
  else if (action === "split" || action === "glue") useEditNotice.setState({ error: null, hint: action })
}
