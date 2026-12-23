// Launchpad ohne Oberfläche: Pads, Stopp und Szenen. Umgeschaltet wird in live.ts, der Song selbst ändert sich nie.
import { barAt } from "../core/bars"
import type { SlotName, Song } from "../types"
import { refuseFrozen } from "./blockActions"
import { songEnd } from "./facts"
import { beginPads, clearLive, hush, isLocked, quietOnes, refuseLocked, switchTracks, trackOf } from "./live"
import { isPlace, STOP, type LiveSlot } from "./livePlan"
import { play, position, seek, usePlayer } from "./player"
import { useStudio } from "./store"

export { setOnlyPads, useLaunchpad } from "./live"

/** Ein gestarteter Pad beginnt das Spielen, aus dem Stillstand mit der Wiedergabe. Ein Stopp allein beginnt nichts. */
function launch(song: Song, wishes: Map<string, LiveSlot>): void {
  const { state, loading } = usePlayer.getState()
  const starts = [...wishes.values()].some(isPlace)
  const still = state === "stopped" && !loading
  if (still && !starts) return
  if (still) {
    // Das Pattern beginnt mit Schritt 1, also am Taktstrich. Hinter dem Songende geht es von vorn los.
    const at = position()
    const from = at >= songEnd(song) ? 0 : barAt(song.signature_map, at).start
    if (from !== at) seek(from)
  }
  if (starts) beginPads(song)
  const quiet = quietOnes(song, wishes)
  switchTracks(song, new Map([...wishes, ...quiet]))
  hush(quiet.keys())
  if (!still) return
  void play().then(() => {
    // Gescheitert oder beim Laden gestoppt: Der Zustand des Spielers hat sich dann nie geändert.
    const now = usePlayer.getState()
    if (now.state === "stopped" && !now.loading) clearLive()
  })
}

/**
 * Startet einen Pad, im Lauf am nächsten Taktende, sonst sofort. Direkt aus einem Klick oder Tastendruck aufrufen, sonst
 * sperrt der Browser den Ton. Ein leerer Platz ändert nichts.
 */
export function startPad(trackId: string, slot: SlotName): void {
  const { song } = useStudio.getState()
  const track = trackOf(song, trackId)
  if (!song || track?.kind !== "midi" || track.slots?.[slot] === undefined) return
  if (track.frozen) return refuseFrozen(trackId)
  if (isLocked(trackId)) return refuseLocked()
  launch(song, new Map([[trackId, slot]]))
}

/** Die Spur schweigt ab dem nächsten Taktende, auch eine Audiospur oder eingefrorene. */
export function stopPad(trackId: string): void {
  const { song } = useStudio.getState()
  if (!song || !trackOf(song, trackId)) return
  if (isLocked(trackId)) return refuseLocked()
  launch(song, new Map([[trackId, STOP]]))
}

/** Alle Spuren schweigen ab dem nächsten Taktende, die Wiedergabe läuft weiter. Die Spur, die aufnimmt, bleibt. */
export function stopAllPads(): void {
  const { song } = useStudio.getState()
  if (song) launch(song, new Map(song.tracks.filter((t) => !isLocked(t.id)).map((t) => [t.id, STOP])))
}

/** Startet eine Zeile auf allen MIDI-Spuren im selben Takt. Leere Plätze und eingefrorene Spuren schweigen dann. */
export function startScene(slot: SlotName): void {
  const { song } = useStudio.getState()
  if (!song) return
  launch(song, new Map(song.tracks.flatMap((t): [string, LiveSlot][] =>
    (t.kind !== "midi" || isLocked(t.id) ? [] : [[t.id, !t.frozen && t.slots?.[slot] !== undefined ? slot : STOP]]))))
}
