// Befehle der Tasten für alles, was ausgewählt ist: Blöcke, Audio-Clips oder beides zusammen. Beides zusammen ist ein Schritt im Verlauf.
import { tempoClock } from "../core/time"
import { clipParts } from "../edit/clipboard"
import { chosenClips } from "../edit/clips"
import type { Song } from "../types"
import { oneStep, possible, runAction, useEditNotice, type BlockAction } from "./blockActions"
import { getAudio, getClip, getWait, putClip } from "./clipboard"
import { canClip, heldClips, runClipAction, selectedClips, type ClipAction } from "./clipActions"
import { position, seek, usePlayer } from "./player"
import { select, selected } from "./selection"
import { useStudio } from "./store"

/** Eine Geister-Kopie teilt sich ihre Noten. Clips teilen sich ihre Datei ohnehin, dort ist es eine Kopie. Stumm schalten und lösen gibt es für sie nicht. */
const FOR_CLIPS: Partial<Record<BlockAction, ClipAction>> = { cut: "delete", split: "split", glue: "glue", double: "double", ghost: "double", delete: "delete" }

function copy(song: Song, clips: string[]): void {
  const parts = clipParts(song, [...selected()]), clock = tempoClock(song.tempo_map)
  const chosen = selected(), starts = song.tracks.flatMap((t) => (t.kind === "midi" ? t.parts.filter((p) => chosen.has(p.id)).map((p) => p.tick_start) : []))
  if (!parts || clips.length === 0) return putClip(parts, heldClips(song, clips))
  const first = Math.min(...starts), firstClip = Math.min(...chosenClips(song, clips).map((c) => c.t_start))
  const start = Math.min(clock.toSeconds(first), firstClip)
  putClip(parts, heldClips(song, clips), { ticks: Math.max(0, first - Math.round(clock.toTicks(start))), seconds: firstClip - start })
}

/** Fügt Blöcke und Clips mit ihrem Abstand ein. Danach ist beides ausgewählt, der Abspielstrich steht hinter dem Letzten. */
function paste(song: Song, tick: number): void {
  const clock = tempoClock(song.tempo_map), wait = getWait(), ends: number[] = [], added: string[] = []
  const run = (act: () => void) => { act(); ends.push(position()); added.push(...selected()) }
  oneStep(() => {
    run(() => runAction("paste", tick + wait.ticks))
    run(() => runClipAction("paste", clock.toTicks(clock.toSeconds(tick) + wait.seconds)))
  })
  select(added)
  if (usePlayer.getState().state === "stopped") seek(Math.max(...ends))
}

/** `tick`: Stelle zum Teilen und Einfügen */
export function runChosen(action: BlockAction, tick: number): void {
  const { song } = useStudio.getState()
  if (!song) return
  if (action === "paste") {
    if (getAudio().length === 0) return runAction(action, tick)
    return getClip() ? paste(song, tick) : runClipAction(action, tick)
  }
  const clips = selectedClips(song)
  if (clips.length === 0) return runAction(action, tick)
  if (action === "copy" || action === "cut") copy(song, clips)
  if (action === "copy") return
  const own = FOR_CLIPS[action], can = possible(song, selected(), tick)
  const parts = can.any && (action === "split" || action === "glue" || action === "release" ? can[action] : true)
  const audio = own !== undefined && canClip(song, own, tick)
  if (!parts && !audio) {
    if (action === "split" || action === "glue") useEditNotice.setState({ error: null, hint: action })
    return
  }
  const chosen = [...selected()], added: string[] = []
  oneStep(() => {
    // Verdoppeln wählt die Kopien aus, die Clips brauchen danach noch die alte Auswahl.
    if (parts) { runAction(action === "cut" ? "delete" : action, tick); added.push(...selected()) }
    if (audio) { select(chosen); runClipAction(own, tick); added.push(...selected()) }
  })
  if (own === "double") select(added)
}
