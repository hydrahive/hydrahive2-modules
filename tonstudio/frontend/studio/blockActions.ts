// Befehle für die ausgewählten Blöcke, gleich für Tasten, Menü und Maus. Gerechnet wird in edit/parts.ts.
import { create } from "zustand"
import { clipParts, pasteParts } from "../edit/clipboard"
import { addedClips } from "../edit/clips"
import { EditError } from "../edit/errors"
import { patternUsers } from "../edit/limits"
import { addedParts, copyParts, deleteParts, glueParts, muteParts, releaseParts, splitParts } from "../edit/parts"
import { EngineError } from "../engine/errors"
import type { Part, Song } from "../types"
import { getClip, isClipFromHere, putClip } from "./clipboard"
import { seek, usePlayer } from "./player"
import { select, selected } from "./selection"
import { BUILTIN, isMissing, useSounds } from "./soundStore"
import { useStudio } from "./store"

/** Befehl, der gerade nichts bewirkt. Der Hinweis dazu heißt `edit_hint_…`. */
export type EditHint = "paste" | "list_place" | "paste_audio" | "split" | "glue" | "release" | "section" | "frozen" | "paste_bank" | "paste_pads" | "paste_bank_pads"
  | "tempo" | "signature" | "signature_same" | "ramp" | "audio_tempo" | "chords_none" | "chords_unclear" | "chords_same" | "notes_same" | "notes_place" | "notes_clip"
  | "step_full" | "step_tie" | "step_back" | "step_chord" | "midi_samples" | "record_none" | "record_full" | "live_record" | "pads_full" | "clip_bars" | "score_muted" | "score_range" | "score_taken" | "score_drums" | "mic_full" | "mic_rate" | "proposal_busy" | "proposal_decided" | "proposal_lyrics_changed" | "proposal_lyrics_unsaved"
interface Notice {
  error: unknown
  hint: EditHint | null
  /** Eingefrorene Spur, um die es geht */
  trackId?: string
}
const QUIET: Notice = { error: null, hint: null, trackId: undefined }

/** Meldung zur letzten Änderung am Song */
export const useEditNotice = create<Notice>()(() => QUIET)
export const clearNotice = (): void => useEditNotice.setState(QUIET)

/** Hinweis, dass eine Spur eingefroren ist, mit Knopf zum Auftauen */
export const refuseFrozen = (trackId: string): void => useEditNotice.setState({ error: null, hint: "frozen", trackId })
useStudio.subscribe(({ refused }, before) => {
  if (refused && refused !== before.refused) refuseFrozen(refused.trackId)
})

useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id !== before?.id || song?.tracks !== before?.tracks || song?.sections !== before?.sections) clearNotice()
})

let shared: string | undefined
let shares = 0
/** Alles, was `fn` am Song ändert, ist im Verlauf ein Schritt. */
export function oneStep(fn: () => void): void {
  shared = `together ${++shares}`
  try { fn() } finally { shared = undefined }
}

/**
 * Ändert den Song als einen Schritt. Passt es nicht in die Grenzen, bleibt er und die Meldung erscheint.
 * `merge` wie bei `useStudio.change`
 */
export function editSong(label: string, fn: (song: Song) => Song, merge?: string): void {
  clearNotice()
  try {
    useStudio.getState().change(label, fn, merge ?? shared)
  } catch (error) {
    if (!(error instanceof EditError || error instanceof EngineError)) throw error
    useEditNotice.setState({ error })
  }
}

/** Blöcke und Clips, die es vorher nicht gab */
export const addedBlocks = (before: Song, after: Song): string[] => [...addedParts(before, after), ...addedClips(before, after)]

/** Wie `editSong`, für Blöcke und Clips. `pickNew`: Neue Blöcke sind danach ausgewählt. */
export function editParts(label: string, fn: (song: Song) => Song, pickNew = false): void {
  const { song } = useStudio.getState()
  if (!song) return
  editSong(label, fn)
  const next = useStudio.getState().song
  if (pickNew && next && next !== song) select(addedBlocks(song, next))
}

/** Was mit der Auswahl gerade geht */
export interface Possible {
  /** Es ist etwas ausgewählt. */
  any: boolean
  paste: boolean
  split: boolean
  glue: boolean
  release: boolean
  /** Alle sind stumm: Der nächste Druck macht sie wieder hörbar. */
  allMuted: boolean
}

export function possible(song: Song, ids: ReadonlySet<string>, tick: number): Possible {
  const users = patternUsers(song)
  const out: Possible = { any: false, paste: getClip() !== null, split: false, glue: false, release: false, allMuted: true }
  const all: Part[] = []
  for (const track of song.tracks) {
    if (track.kind !== "midi") continue
    const count = { true: 0, false: 0 }
    for (const part of track.parts) {
      if (!ids.has(part.id)) continue
      all.push(part)
      count[`${part.mute}`]++
      if (!part.mute) out.allMuted = false
      if (tick > part.tick_start && tick < part.tick_start + part.length) out.split = true
    }
    if (count.true > 1 || count.false > 1) out.glue = true
  }
  out.any = all.length > 0
  out.release = all.some((p) => users.get(p.pattern_id)! > 1)
  return out
}

export const BLOCK_ACTIONS = ["cut", "copy", "paste", "split", "glue", "double", "ghost", "release", "mute", "delete"] as const
export type BlockAction = (typeof BLOCK_ACTIONS)[number]

/** `tick`: Stelle zum Teilen und Einfügen */
export function runAction(action: BlockAction, tick: number): void {
  const { song } = useStudio.getState()
  const set = selected()
  if (!song || (set.size === 0 && action !== "paste")) return
  const ids = [...set]
  const can = possible(song, set, tick)
  if ((action === "paste" || action === "split" || action === "glue" || action === "release") && !can[action]) {
    useEditNotice.setState({ error: null, hint: action })
    return
  }
  if (action === "paste") return paste(tick)
  if (action === "cut" || action === "copy") {
    const clip = clipParts(song, ids)
    if (!clip) return
    putClip(clip)
    if (action === "cut") editParts("cut", (s) => deleteParts(s, ids))
    return
  }
  if (action === "split") editParts("split", (s) => splitParts(s, ids, tick))
  else if (action === "glue") editParts("glue", (s) => glueParts(s, ids))
  else if (action === "double") editParts("double", (s) => copyParts(s, ids, { ticks: span(s, set) }), true)
  else if (action === "ghost") editParts("ghost", (s) => copyParts(s, ids, { ticks: span(s, set) }, true), true)
  else if (action === "release") editParts("release", (s) => releaseParts(s, ids))
  else if (action === "mute") editParts("block_mute", (s) => muteParts(s, ids, !can.allMuted))
  else editParts("delete", (s) => deleteParts(s, ids))
}

/** Danach steht der Abspielstrich hinter dem Eingefügten: Noch einmal einfügen setzt fort, statt darüber zu stapeln. */
function paste(tick: number): void {
  const clip = getClip()
  const before = useStudio.getState().song
  if (!clip) return
  let replaced = false
  editParts("paste", (s) => pasteParts(s, clip, tick, (soundfont) => {
    const here = hasBank(soundfont)
    if (!here) replaced = true
    return here
  }, isClipFromHere()), true)
  if (useStudio.getState().song !== before && usePlayer.getState().state === "stopped") seek(tick + clip.length)
  const after = useStudio.getState().song
  if (!before || !after || after === before) return
  // Neu angelegte Spuren gehören zu den letzten des Kopierten. Eigene Samples kommen nicht in ein anderes Projekt mit.
  const added = after.tracks.length - before.tracks.length
  const dropped = !isClipFromHere() && added > 0 && clip.tracks.slice(-added).some(({ source }) => source.pads)
  if (replaced || dropped) useEditNotice.setState({ error: null, hint: replaced && dropped ? "paste_bank_pads" : dropped ? "paste_pads" : "paste_bank" })
}

/** Solange die Klangbänke des Projekts nicht bekannt sind, zählt, ob das Kopierte von hier stammt. */
function hasBank(soundfont: string): boolean {
  const { banks, projectId } = useSounds.getState()
  if (soundfont === BUILTIN) return true
  return banks !== null && projectId === useStudio.getState().projectId ? !isMissing(banks, soundfont) : isClipFromHere()
}

/** Länge vom ersten Anfang bis zum letzten Ende: So weit rückt eine verdoppelte Auswahl nach hinten. */
function span(song: Song, ids: ReadonlySet<string>): number {
  let from = Infinity
  let to = 0
  for (const track of song.tracks) {
    if (track.kind !== "midi") continue
    for (const p of track.parts) {
      if (!ids.has(p.id)) continue
      from = Math.min(from, p.tick_start)
      to = Math.max(to, p.tick_start + p.length)
    }
  }
  return to - from
}
